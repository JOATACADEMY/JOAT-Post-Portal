
"use strict";

/*
 * JOAT Post Portal
 * Dashboard and document exchange controller
 */

document.addEventListener("DOMContentLoaded", async () => {
    const app = window.JOAT;

    if (!app) {
        window.location.replace("login.html");
        return;
    }

    const DOCUMENT_ENDPOINT =
        `${app.SUPABASE_URL}/functions/v1/joat-documents`;

    const session = await app.verifySession();
    if (!session) return;

    const account = session.account || session.user || session;
    const isAdmin = account.is_admin === true;

    const welcome = document.getElementById("welcome");
    const adminButton = document.getElementById("adminbtn");
    const logoutButton = document.getElementById("logout");
    const refreshButton = document.getElementById("refreshbuckets");
    const uploadForm = document.getElementById("upload");

    const incoming = document.getElementById("in");
    const outgoing = document.getElementById("out");
    const capacity = document.getElementById("capacity");

    const viewer = document.getElementById("viewer");
    const viewTitle = document.getElementById("viewtitle");
    const viewContent = document.getElementById("viewcontent");
    const viewActions = document.getElementById("viewactions");

    let bulkBusy = false;
    let refreshVersion = 0;

    if (welcome) {
        welcome.textContent =
            `Welcome, ${account.account_name || account.name || "User"}`;
    }

    if (adminButton) adminButton.hidden = !isAdmin;

    // ----------------------------------------
    // DOCUMENT API
    // ----------------------------------------

    async function documentRequest(action, payload = {}) {
        try {
            return await app.request(DOCUMENT_ENDPOINT, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${app.getToken()}`
                },
                body: JSON.stringify({ action, ...payload })
            });
        } catch (error) {
            if (error?.status === 401) {
                app.clearSession();
                window.location.replace("login.html");
            }
            throw error;
        }
    }

    async function uploadRequest(formData) {
        try {
            return await app.request(DOCUMENT_ENDPOINT, {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${app.getToken()}`
                },
                body: formData
            });
        } catch (error) {
            if (error?.status === 401) {
                app.clearSession();
                window.location.replace("login.html");
            }
            throw error;
        }
    }

    function showError(error) {
        app.showMessage(
            error?.message || "The operation could not be completed.",
            "error"
        );
    }

    // ----------------------------------------
    // NAVIGATION
    // ----------------------------------------

    const tabs = document.querySelectorAll("[data-tab]");
    const sections = document.querySelectorAll(".tab");

    function openTab(name) {
        if (name === "admin" && !isAdmin) {
            app.showMessage(
                "You are not authorised to access the owner dashboard.",
                "error"
            );
            return;
        }

        const target = document.getElementById(name);
        if (!target) return;

        sections.forEach(section => {
            section.hidden = section.id !== name;
        });

        tabs.forEach(button => {
            button.classList.toggle(
                "active",
                button.dataset.tab === name
            );
        });

        if (name === "buckets") refreshBuckets();
        if (name === "complaint") loadComplaints();
        if (name === "admin" && isAdmin) loadAdminDashboard();
    }

    tabs.forEach(button => {
        button.addEventListener("click", () => {
            openTab(button.dataset.tab);
        });
    });

    // ----------------------------------------
    // DOCUMENT VIEWER
    // ----------------------------------------

    function closeViewer() {
        if (viewer) viewer.hidden = true;
        if (viewContent) viewContent.replaceChildren();
        if (viewActions) viewActions.replaceChildren();
    }

    // Edit a local workbook copy. Nothing is uploaded until the user sends it.
    async function showExcelDocument(title, url) {
        if (!viewer || !viewContent || !viewTitle || !window.XLSX) throw new Error("Excel viewer unavailable.");
        viewTitle.textContent = title;
        viewContent.textContent = "Loading Excel document...";
        if (viewActions) viewActions.replaceChildren();
        viewer.hidden = false;
        const response = await fetch(url);
        if (!response.ok) throw new Error("Unable to load Excel document.");
        const workbook = XLSX.read(await response.arrayBuffer(), { type: "array", cellStyles: true });
        const controls = document.createElement("div");
        const select = document.createElement("select");
        const area = document.createElement("div");
        area.style.overflow = "auto";
        area.style.maxHeight = "60vh";
        const note = document.createElement("p");
        note.textContent = "Edit cells, then save an Excel copy to your device. Changes are not uploaded automatically. Complex Excel formatting or features may not be preserved; use the original in Excel when needed.";
        workbook.SheetNames.forEach(name => {
            const option = document.createElement("option");
            option.value = name; option.textContent = name; select.appendChild(option);
        });
        const save = createButton("Save edited Excel copy", () => {
            XLSX.writeFile(workbook, title.replace(/\.xlsx$/i, "") + "-edited.xlsx", { cellStyles: true });
        });
        function render() {
            const sheet = workbook.Sheets[select.value];
            const range = sheet["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : {s:{r:0,c:0},e:{r:0,c:0}};
            const table = document.createElement("table");
            table.className = "excel-edit-grid";
            // Include a few blank rows/columns for data entry; limit DOM size.
            const endR = Math.min(range.e.r + 5, range.s.r + 199);
            const endC = Math.min(range.e.c + 3, range.s.c + 49);
            const heading = document.createElement("tr");
            heading.appendChild(document.createElement("th"));
            for (let c = range.s.c; c <= endC; c++) {
                const th = document.createElement("th"); th.textContent = XLSX.utils.encode_col(c); heading.appendChild(th);
            }
            table.appendChild(heading);
            for (let r = range.s.r; r <= endR; r++) {
                const tr = document.createElement("tr");
                const th = document.createElement("th"); th.textContent = String(r + 1); tr.appendChild(th);
                for (let c = range.s.c; c <= endC; c++) {
                    const address = XLSX.utils.encode_cell({r,c});
                    const cell = sheet[address];
                    const td = document.createElement("td");
                    const input = document.createElement("input");
                    input.setAttribute("aria-label", address);
                    input.value = cell ? (cell.f ? "=" + cell.f : String(cell.v ?? "")) : "";
                    input.addEventListener("change", () => {
                        const value = input.value;
                        const old = sheet[address] || {};
                        const next = { ...old };
                        delete next.f; delete next.w; delete next.h; delete next.r;
                        if (value.startsWith("=")) { next.t = "n"; next.f = value.slice(1); delete next.v; }
                        else if (value !== "" && /^-?(?:\d+\.?\d*|\.\d+)$/.test(value) && !/^0\d/.test(value)) { next.t = "n"; next.v = Number(value); }
                        else { next.t = "s"; next.v = value; }
                        sheet[address] = next;
                        const current = sheet["!ref"] ? XLSX.utils.decode_range(sheet["!ref"]) : {s:{r,c},e:{r,c}};
                        current.s.r = Math.min(current.s.r,r); current.s.c = Math.min(current.s.c,c);
                        current.e.r = Math.max(current.e.r,r); current.e.c = Math.max(current.e.c,c);
                        sheet["!ref"] = XLSX.utils.encode_range(current);
                    });
                    td.appendChild(input); tr.appendChild(td);
                }
                table.appendChild(tr);
            }
            area.replaceChildren(table);
            if (range.e.r > endR || range.e.c > endC) {
                const warning = document.createElement("p");
                warning.textContent = "Only the first 200 rows and 50 columns of the used range are shown. Download the original for the full workbook.";
                area.prepend(warning);
            }
        }
        select.addEventListener("change", render);
        controls.append(select, save);
        viewContent.replaceChildren(note, controls, area);
        render();
    }
    async function showDocument(title, url) {
        if (!viewer || !viewContent || !viewTitle) {
            throw new Error("The in-app PDF viewer is unavailable.");
        }

        viewTitle.textContent = title;
        viewContent.replaceChildren();
        if (viewActions) viewActions.replaceChildren();
        viewer.hidden = false;

        const status = document.createElement("p");
        status.textContent = "Loading PDF…";
        status.setAttribute("role", "status");
        viewContent.appendChild(status);

        try {
            // PDF.js renders pages into canvases instead of relying on the
            // phone's built-in PDF iframe, which can show a blank page.
            const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");
            pdfjs.GlobalWorkerOptions.workerSrc =
                "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";

            const response = await fetch(url, { credentials: "omit" });
            if (!response.ok) throw new Error(`PDF download failed (${response.status}).`);
            const bytes = await response.arrayBuffer();
            const pdf = await pdfjs.getDocument({ data: bytes }).promise;

            let pageNumber = 1;
            let scale = 1.15;
            const toolbar = document.createElement("div");
            toolbar.className = "pdf-toolbar";
            const previous = createButton("Previous", () => { pageNumber = Math.max(1, pageNumber - 1); renderPage(); });
            const next = createButton("Next", () => { pageNumber = Math.min(pdf.numPages, pageNumber + 1); renderPage(); });
            const zoomOut = createButton("−", () => { scale = Math.max(.5, scale - .15); renderPage(); });
            const zoomIn = createButton("+", () => { scale = Math.min(3, scale + .15); renderPage(); });
            const pageLabel = document.createElement("span");
            pageLabel.className = "pdf-page-label";
            const canvas = document.createElement("canvas");
            canvas.className = "pdf-page-canvas";
            canvas.setAttribute("aria-label", "PDF page");
            const stage = document.createElement("div");
            stage.className = "pdf-page-stage";
            stage.appendChild(canvas);
            toolbar.append(previous, pageLabel, next, zoomOut, zoomIn);
            viewContent.replaceChildren(toolbar, stage);

            async function renderPage() {
                const page = await pdf.getPage(pageNumber);
                const viewport = page.getViewport({ scale });
                const context = canvas.getContext("2d", { alpha: false });
                const ratio = Math.min(window.devicePixelRatio || 1, 2);
                canvas.width = Math.floor(viewport.width * ratio);
                canvas.height = Math.floor(viewport.height * ratio);
                canvas.style.width = `${Math.floor(viewport.width)}px`;
                canvas.style.height = `${Math.floor(viewport.height)}px`;
                await page.render({ canvasContext: context, viewport,
                    transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0] }).promise;
                pageLabel.textContent = `Page ${pageNumber} of ${pdf.numPages}`;
                previous.disabled = pageNumber <= 1;
                next.disabled = pageNumber >= pdf.numPages;
            }
            await renderPage();
        } catch (error) {
            viewContent.replaceChildren();
            const message = document.createElement("p");
            message.className = "pdf-error";
            message.textContent = `This PDF could not be displayed inside the portal. ${error.message || "Please check your connection and try again."}`;
            const download = createButton("Download PDF", () => {
                const link = document.createElement("a");
                link.href = url; link.download = title || "document.pdf";
                document.body.appendChild(link); link.click(); link.remove();
            });
            viewContent.append(message, download);
            // Keep the viewer visible so the user can read the explanation
            // and use the fallback download action.
        }
    }

    document.getElementById("closeview")
        ?.addEventListener("click", closeViewer);

    // ----------------------------------------
    // BUTTON HELPER
    // ----------------------------------------

    function createButton(label, action, className = "") {
        const button = document.createElement("button");

        button.type = "button";
        button.textContent = label;

        if (className) button.className = className;

        button.addEventListener("click", action);

        return button;
    }

    // ----------------------------------------
    // BUCKET SELECTION
    // ----------------------------------------

    function getSelections(direction) {
        const container =
            direction === "incoming" ? incoming : outgoing;

        if (!container) return [];

        return Array.from(
            container.querySelectorAll(".document-select:checked")
        );
    }

    function allSelected(direction) {
        const container = direction === "incoming" ? incoming : outgoing;
        const inputs = container ? Array.from(container.querySelectorAll(".document-select:not(:disabled)")) : [];
        return inputs.length > 0 && inputs.every(input => input.checked);
    }

    function selectBucket(direction, checked) {
        if (bulkBusy) return;

        const container =
            direction === "incoming" ? incoming : outgoing;

        if (!container) return;

        container.querySelectorAll(".document-select:not(:disabled)")
            .forEach(input => {
                input.checked = checked;
            });
    }

    document.getElementById("selectallout")
        ?.addEventListener("click", () => {
            selectBucket("outgoing", !allSelected("outgoing"));
        });

    document.getElementById("clearout")
        ?.addEventListener("click", () => {
            selectBucket("outgoing", false);
        });

    document.getElementById("selectallin")
        ?.addEventListener("click", () => {
            selectBucket("incoming", !allSelected("incoming"));
        });

    document.getElementById("clearin")
        ?.addEventListener("click", () => {
            selectBucket("incoming", false);
        });

    // ----------------------------------------
    // BULK DELETE / RECALL
    // ----------------------------------------

    async function processSelected(direction) {
        if (bulkBusy) return;

        const selected = getSelections(direction);

        if (!selected.length) {
            app.showMessage(
                "Please select at least one document first.",
                "error"
            );
            return;
        }

        const isIncoming = direction === "incoming";

        const ids = [...new Set(
            selected.map(input => input.value).filter(Boolean)
        )];

        if (!ids.length) {
            app.showMessage("No valid items selected.", "error");
            return;
        }

        const message = isIncoming
            ? `Remove ${ids.length} selected document(s) from your view?`
            : `Recall ${ids.length} selected batch(es)? This affects the entire batch, including other documents in that batch.`;

        if (!confirm(message)) return;

        bulkBusy = true;

        const controls = document.querySelectorAll(
            "#selectallout, #deleteout, #clearout, " +
            "#selectallin, #deletein, #clearin, #refreshbuckets"
        );

        controls.forEach(button => {
            button.disabled = true;
        });

        let success = 0;
        let failed = 0;
        let lastError = "";

        try {
            for (const id of ids) {
                try {
                    if (isIncoming) {
                        await documentRequest("delete", {
                            delivery_id: id
                        });
                    } else {
                        await documentRequest("recall", {
                            batch_id: id
                        });
                    }

                    success++;
                } catch (error) {
                    failed++;
                    lastError =
                        error?.message || "Operation failed.";
                }
            }

            await refreshBuckets();

            if (failed) {
                app.showMessage(
                    `${success} completed; ${failed} failed. ${lastError}`,
                    "error"
                );
            } else {
                app.showMessage(
                    isIncoming
                        ? `${success} document(s) removed from your view.`
                        : `${success} batch(es) recalled successfully.`,
                    "success"
                );
            }
        } finally {
            bulkBusy = false;

            controls.forEach(button => {
                button.disabled = false;
            });
        }
    }

    document.getElementById("deletein")
        ?.addEventListener("click", () => {
            processSelected("incoming");
        });

    document.getElementById("deleteout")
        ?.addEventListener("click", () => {
            processSelected("outgoing");
        });

    // ----------------------------------------
    // DOCUMENT CARDS
    // ----------------------------------------

    function createDocumentCard(item, direction) {
        const doc = item.document || {};
        const other = item.other_account || {};

        const card = document.createElement("article");
        card.className = "document-card";

        const selectionLabel = document.createElement("label");
        selectionLabel.className = "check";

        const selection = document.createElement("input");
        selection.type = "checkbox";
        selection.className = "document-select";

        selection.value = direction === "incoming"
            ? (item.id || "")
            : (item.batch_id || "");

        selection.disabled = !selection.value;

        selectionLabel.append(
            selection,
            document.createTextNode(" Select document")
        );

        const heading = document.createElement("h3");
        heading.textContent = doc.original_filename || "Document";

        const details = document.createElement("p");

        details.textContent =
            `${doc.document_type || "Document"} · ` +
            `${app.formatBytes(doc.size_bytes || 0)} Â· ` +
            `${direction === "incoming" ? "From: " : "To: "}` +
            `${other.account_name || other.reference_id || "Unknown account"}`;

        const status = document.createElement("p");
        status.textContent = `Status: ${item.status || "pending"}`;

        card.append(selectionLabel, heading, details, status);

        card.appendChild(createButton("View Document", async () => {
            try {
                const result = await documentRequest("download", {
                    document_id: item.document_id
                });
                if (!result.url) throw new Error("No document link was returned.");
                const name = (doc.original_filename || "").toLowerCase();
                if (name.endsWith(".pdf")) {
                    showDocument(doc.original_filename, result.url);
                } else if (name.endsWith(".xlsx")) {
                    await showExcelDocument(doc.original_filename, result.url);
                } else {
                    throw new Error("Only PDF and XLSX documents can be viewed.");
                }
            } catch (error) {
                closeViewer();
                showError(error);
            }
        }));
        // Download document

        card.appendChild(createButton("Download", async () => {
            try {
                const result = await documentRequest("download", {
                    document_id: item.document_id
                });

                if (!result.url) {
                    throw new Error("No download link was returned.");
                }

                const link = document.createElement("a");
                link.href = result.url;
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.download = doc.original_filename || "document";
                document.body.appendChild(link);
                link.click();
                link.remove();
            } catch (error) {
                showError(error);
            }
        }));

        // Mark incoming document as received

        if (direction === "incoming" && item.status === "pending") {
            card.appendChild(createButton("Mark Received", async () => {
                try {
                    await documentRequest("receive", {
                        delivery_id: item.id
                    });

                    await refreshBuckets();

                    app.showMessage(
                        "Document marked as received.",
                        "success"
                    );
                } catch (error) {
                    showError(error);
                }
            }));
        }

        // Return a completed PDF script to the original sender.
        if (
            direction === "incoming" &&
            ["question", "prepared"].includes(doc.document_type) &&
            item.status !== "returned" &&
            other.reference_id
        ) {
            card.appendChild(createButton("Return Completed Script", async () => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = ".pdf,application/pdf";
                input.addEventListener("change", async () => {
                    const file = input.files?.[0];
                    if (!file) return;
                    if (!file.name.toLowerCase().endsWith(".pdf") || file.size > 10 * 1024 * 1024) {
                        app.showMessage("Select one PDF file no larger than 10 MiB.", "error");
                        return;
                    }
                    try {
                        const form = new FormData();
                        form.set("action", "upload");
                        form.set("type", "marked");
                        form.set("targets", other.reference_id);
                        form.append("files", file, file.name);
                        const result = await uploadRequest(form);
                        await documentRequest("return", { delivery_id: item.id });
                        await refreshBuckets();
                        app.showMessage(
                            `Completed script sent to ${other.account_name || other.reference_id}.`,
                            "success"
                        );
                    } catch (error) {
                        showError(error);
                    }
                }, { once: true });
                input.click();
            }));
        }

        // Delete incoming document from own view

        if (direction === "incoming") {
            card.appendChild(createButton(
                "Delete From My View",
                async () => {
                    if (!confirm("Remove this document from your view?")) {
                        return;
                    }

                    try {
                        await documentRequest("delete", {
                            delivery_id: item.id
                        });

                        await refreshBuckets();

                        app.showMessage(
                            "Document removed from your view.",
                            "success"
                        );
                    } catch (error) {
                        showError(error);
                    }
                },
                "danger"
            ));
        }

        // Recall outgoing batch

        if (direction === "outgoing") {
            card.appendChild(createButton(
                "Recall Batch",
                async () => {
                    if (!confirm("Recall this entire document batch?")) {
                        return;
                    }

                    try {
                        await documentRequest("recall", {
                            batch_id: item.batch_id
                        });

                        await refreshBuckets();

                        app.showMessage(
                            "Batch recalled successfully.",
                            "success"
                        );
                    } catch (error) {
                        showError(error);
                    }
                },
                "danger"
            ));
        }

        return card;
    }

    // ----------------------------------------
    // RENDER DOCUMENTS
    // ----------------------------------------

    function renderDocuments(container, documents, direction) {
        if (!container) return;

        container.replaceChildren();

        if (!documents.length) {
            const empty = document.createElement("p");
            empty.textContent = "No documents available.";
            container.appendChild(empty);
            return;
        }

        documents.forEach(item => {
            container.appendChild(
                createDocumentCard(item, direction)
            );
        });
    }

    async function refreshBuckets() {
        if (!incoming || !outgoing) return;

        const version = ++refreshVersion;

        incoming.textContent = "Loading incoming documents...";
        outgoing.textContent = "Loading outgoing documents...";

        try {
            const [received, sent] = await Promise.all([
                documentRequest("list", { direction: "incoming" }),
                documentRequest("list", { direction: "outgoing" })
            ]);

            if (version !== refreshVersion) return;

            renderDocuments(
                incoming,
                received.documents || [],
                "incoming"
            );

            renderDocuments(
                outgoing,
                sent.documents || [],
                "outgoing"
            );

            if (capacity) {
                capacity.textContent =
                    `Receive bucket: ${(received.documents || []).length} active document delivery(ies).`;
            }

            const stats = document.getElementById("stats");
            if (stats) {
                stats.textContent =
                    `Incoming documents: ${(received.documents || []).length} · Outgoing recipient deliveries: ${(sent.documents || []).length}`;
            }

            app.showMessage(
                "Document buckets refreshed.",
                "success"
            );
        } catch (error) {
            if (version !== refreshVersion) return;

            incoming.textContent = "Could not load incoming documents.";
            outgoing.textContent = "Could not load outgoing documents.";

            showError(error);
        }
    }

    refreshButton?.addEventListener("click", refreshBuckets);

    // ----------------------------------------
    // UPLOAD AND SEND
    // ----------------------------------------

    if (uploadForm) {

        // Clear the matching preview whenever the form is reset.
        // The browser automatically resets the recipient IDs,
        // imported recipient-list file, selected documents,
        // document type and confirmation checkbox.

        uploadForm.addEventListener("reset", () => {
            const mapping = document.getElementById("mapping");

            if (mapping) {
                mapping.replaceChildren();
            }
        });

        uploadForm.addEventListener("submit", async event => {
            event.preventDefault();

            if (!uploadForm.reportValidity()) return;

            const form = new FormData(uploadForm);

            if (!form.get("confirmed")) {
                app.showMessage(
                    "Please confirm the recipient and document matching.",
                    "error"
                );
                return;
            }

            const files = uploadForm.elements.files.files;

            const targets = String(form.get("targets") || "")
                .split(/\r?\n/)
                .map(value => value.trim())
                .filter(Boolean);

            if (!files.length || !targets.length) {
                app.showMessage(
                    "Select documents and enter recipient Reference IDs.",
                    "error"
                );
                return;
            }

            if (targets.length > 30) {
                app.showMessage(
                    "A batch supports up to 30 recipients.",
                    "error"
                );
                return;
            }

            if (new Set(targets).size !== targets.length) {
                app.showMessage(
                    "Duplicate recipient Reference IDs found.",
                    "error"
                );
                return;
            }

            const type = uploadForm.elements.type.value;

            if (
                (type === "marked" || type === "report") &&
                files.length !== targets.length
            ) {
                app.showMessage(
                    "Select exactly one PDF per recipient.",
                    "error"
                );
                return;
            }

            const totalSize = Array.from(files)
                .reduce((sum, file) => sum + file.size, 0);

            if (Array.from(files).some(
                file => file.size > 10 * 1024 * 1024
            )) {
                app.showMessage(
                    "Each document must be 10 MiB or smaller.",
                    "error"
                );
                return;
            }

            if (totalSize > 20 * 1024 * 1024) {
                app.showMessage(
                    "The combined document size cannot exceed 20 MiB.",
                    "error"
                );
                return;
            }

            const submitButton =
                uploadForm.querySelector('[type="submit"]');

            const resetButton =
                uploadForm.querySelector('[type="reset"]');

            if (submitButton) submitButton.disabled = true;
            if (resetButton) resetButton.disabled = true;

            try {
                form.set("action", "upload");

                const result = await uploadRequest(form);

                uploadForm.reset();

                const mapping = document.getElementById("mapping");
                if (mapping) mapping.replaceChildren();

                await refreshBuckets();

                app.showMessage(
                    `Successfully sent ${result.document_count} document(s) to ${result.recipient_count} recipient(s).`,
                    "success"
                );
            } catch (error) {
                showError(error);
            } finally {
                if (submitButton) submitButton.disabled = false;
                if (resetButton) resetButton.disabled = false;
            }
        });
    }

    // ----------------------------------------
    // PREVIEW MATCHING
    // ----------------------------------------

    document.getElementById("preview")
        ?.addEventListener("click", () => {
            const type = uploadForm?.elements.type.value;

            const targets = uploadForm?.elements.targets.value
                .split(/\r?\n/)
                .map(value => value.trim())
                .filter(Boolean) || [];

            const files = Array.from(
                uploadForm?.elements.files.files || []
            );

            const mapping = document.getElementById("mapping");
            if (!mapping) return;

            mapping.replaceChildren();

            const heading = document.createElement("h3");
            heading.textContent = "Matching Preview";
            mapping.appendChild(heading);

            if (!targets.length || !files.length) {
                mapping.append(
                    "Enter recipient IDs and select documents first."
                );
                return;
            }

            const onePerRecipient =
                type === "marked" || type === "report";

            if (onePerRecipient && files.length !== targets.length) {
                mapping.append(
                    "Error: select exactly one PDF per recipient."
                );
                return;
            }

            if (new Set(targets).size !== targets.length) {
                mapping.append("Error: duplicate Reference IDs found.");
                return;
            }

            targets.forEach((target, index) => {
                const line = document.createElement("p");

                line.textContent = onePerRecipient
                    ? `${target} ← ${files[index].name}`
                    : `${target} â† ${files.length} document(s)`;

                mapping.appendChild(line);
            });
        });

    // ----------------------------------------
    // RECIPIENT LIST IMPORT (XLSX)
    // ----------------------------------------

    document.getElementById("importlist")?.addEventListener("click", async () => {
        const fileInput = document.getElementById("listfile");
        const file = fileInput?.files?.[0];
        if (!file) {
            app.showMessage("Choose an Excel recipient list first.", "error");
            return;
        }
        if (!file.name.toLowerCase().endsWith(".xlsx")) {
            app.showMessage("Recipient lists must be XLSX files.", "error");
            return;
        }
        try {
            const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
            const sheet = workbook.Sheets[workbook.SheetNames[0]];
            if (!sheet) throw new Error("The Excel file contains no worksheets.");
            const rows = XLSX.utils.sheet_to_json(sheet, {
                header: 1,
                raw: false,
                defval: "",
                blankrows: false
            });
            if (!rows.length) throw new Error("The selected worksheet is empty.");
            const firstCell = String(rows[0]?.[0] ?? "").trim().toLowerCase();
            const start = /reference|recipient|account|student.?id|\bid\b/.test(firstCell) ? 1 : 0;
            const refs = [...new Set(rows.slice(start)
                .map(row => String(row?.[0] ?? "").trim())
                .filter(Boolean))];
            if (!refs.length) throw new Error("No Reference IDs were found in the first column.");
            if (refs.length > 30) throw new Error("A batch supports up to 30 recipients.");
            const targets = uploadForm?.elements.targets;
            const existing = String(targets?.value || "").split(/\r?\n/).map(v => v.trim()).filter(Boolean);
            const combined = [...new Set([...existing, ...refs])];
            if (combined.length > 30) throw new Error("The combined recipient list exceeds 30 unique recipients.");
            targets.value = combined.join("\n");
            app.showMessage(`Imported ${refs.length} unique Reference ID(s).`, "success");
        } catch (error) {
            showError(error);
        }
    });

    // ----------------------------------------
    // CHANGE PASSWORD
    // ----------------------------------------

    const passwordForm = document.getElementById("password");
    const showUpdatePassword = document.getElementById("showUpdatePassword");
    showUpdatePassword?.addEventListener("change", () => {
        [passwordForm?.elements.old, passwordForm?.elements.password,
         passwordForm?.elements.confirm].filter(Boolean).forEach(input => {
            input.type = showUpdatePassword.checked ? "text" : "password";
        });
    });
    passwordForm?.addEventListener("submit", async event => {
        event.preventDefault();
        const currentPassword = passwordForm.elements.old.value;
        const newPassword = passwordForm.elements.password.value;
        const confirmation = passwordForm.elements.confirm.value;
        if (newPassword !== confirmation) {
            app.showMessage("The new passwords do not match.", "error");
            return;
        }
        if (newPassword.length < 10 || newPassword.length > 256 ||
            !/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
            app.showMessage("New password must contain at least 10 characters, uppercase and lowercase letters, and a number.", "error");
            return;
        }
        const submit = passwordForm.querySelector('[type="submit"]');
        if (submit) submit.disabled = true;
        try {
            const result = await app.auth("change-password", {
                current_password: currentPassword,
                new_password: newPassword
            });
            passwordForm.reset();
            app.showMessage(result.message || "Password updated successfully.", "success");
        } catch (error) {
            showError(error);
        } finally {
            if (submit) submit.disabled = false;
        }
    });

    // ----------------------------------------
    // COMPLAINTS
    // ----------------------------------------

    async function loadComplaints() {
        const container = document.getElementById("complaints");
        if (!container) return;
        container.textContent = "Loading complaints...";
        try {
            const result = await documentRequest("complaint-list");
            container.replaceChildren();
            const items = result.complaints || [];
            if (!items.length) {
                const empty = document.createElement("p");
                empty.textContent = "No complaints submitted yet.";
                container.appendChild(empty);
                return;
            }
            items.forEach(item => {
                const article = document.createElement("article");
                article.className = "document-card";
                const heading = document.createElement("h3");
                heading.textContent = `Status: ${item.status}`;
                const body = document.createElement("p");
                body.textContent = item.message;
                const date = document.createElement("small");
                date.textContent = new Date(item.created_at).toLocaleString();
                article.append(heading, body, date);
                container.appendChild(article);
            });
        } catch (error) {
            container.textContent = "Could not load complaints.";
            showError(error);
        }
    }

    const complaintForm = document.getElementById("complaintform");
    complaintForm?.addEventListener("submit", async event => {
        event.preventDefault();
        const message = complaintForm.elements.message.value.trim();
        if (!message || message.length > 2000) {
            app.showMessage("Enter a complaint between 1 and 2,000 characters.", "error");
            return;
        }
        const submit = complaintForm.querySelector('[type="submit"]');
        if (submit) submit.disabled = true;
        try {
            await documentRequest("complaint-create", { message });
            complaintForm.reset();
            await loadComplaints();
            app.showMessage("Your complaint has been submitted.", "success");
        } catch (error) {
            showError(error);
        } finally {
            if (submit) submit.disabled = false;
        }
    });

    // ----------------------------------------
    // OWNER DASHBOARD
    // ----------------------------------------

    async function loadAdminDashboard() {
        const container = document.getElementById("admincontent");
        if (!container || !isAdmin) return;
        container.textContent = "Loading owner dashboard...";
        try {
            const result = await documentRequest("admin-overview");
            container.replaceChildren();
            const summary = document.createElement("p");
            const stats = result.summary || {};
            summary.textContent = `Accounts: ${stats.accounts || 0} (${stats.active_accounts || 0} active) · Batches: ${stats.batches || 0} (${stats.active_batches || 0} active) · Open complaints: ${stats.open_complaints || 0}`;
            container.appendChild(summary);

            const accountHeading = document.createElement("h3");
            accountHeading.textContent = "Recent Accounts";
            container.appendChild(accountHeading);
            (result.accounts || []).forEach(account => {
                const line = document.createElement("p");
                const article = document.createElement("article");
                article.className = "document-card";
                const date = value => value ? new Date(value).toLocaleString() : "Not recorded";
                line.textContent = `${account.account_name} · ${account.reference_id} · ${account.is_admin ? "Owner" : "User"} · ${account.is_suspended ? "Suspended" : "Active"}`;
                const activity = document.createElement("p");
                activity.textContent = `Registered: ${date(account.created_at)} | Last login: ${date(account.last_login_at)} | Last logout: ${date(account.last_logout_at)} | Documents sent: ${account.sent_count || 0} | Received: ${account.received_count || 0}`;
                article.append(line, activity);
                if (!account.is_admin) {
                    const action = (label, operation) => createButton(label, async () => {
                        if (!confirm(`${label} ${account.account_name}?`)) return;
                        try {
                            await documentRequest("admin-user-action", { account_id: account.id, operation });
                            await loadAdminDashboard();
                            app.showMessage("Account updated.", "success");
                        } catch (error) { showError(error); }
                    });
                    article.append(action(account.is_suspended ? "Restore user" : "Suspend user", account.is_suspended ? "restore" : "suspend"));
                    article.append(action("Delete user (archive)", "delete"));
                }
                container.appendChild(article);
            });

            const batchHeading = document.createElement("h3");
            batchHeading.textContent = "Recent Document Batches";
            container.appendChild(batchHeading);
            (result.batches || []).forEach(batch => {
                const line = document.createElement("p");
                line.textContent = `${batch.document_type} · ${batch.recipient_count} recipient(s) · ${batch.status} · ${app.formatBytes(batch.total_size_bytes)}`;
                container.appendChild(line);
            });

            const complaintHeading = document.createElement("h3");
            complaintHeading.textContent = "Complaints Requiring Review";
            container.appendChild(complaintHeading);
            (result.complaints || []).forEach(item => {
                const article = document.createElement("article");
                article.className = "document-card";
                const title = document.createElement("strong");
                title.textContent = `${item.account?.account_name || "Account"} (${item.account?.reference_id || "Unknown ID"}) · ${item.status}`;
                const message = document.createElement("p");
                message.textContent = item.message;
                const select = document.createElement("select");
                ["open", "reviewing", "resolved", "closed"].forEach(status => {
                    const option = document.createElement("option");
                    option.value = status;
                    option.textContent = status;
                    option.selected = item.status === status;
                    select.appendChild(option);
                });
                const save = createButton("Update Status", async () => {
                    save.disabled = true;
                    try {
                        await documentRequest("admin-complaint-update", {
                            complaint_id: item.id,
                            status: select.value
                        });
                        await loadAdminDashboard();
                        app.showMessage("Complaint status updated.", "success");
                    } catch (error) {
                        showError(error);
                        save.disabled = false;
                    }
                });
                article.append(title, message, select, save);
                container.appendChild(article);
            });
        } catch (error) {
            container.textContent = "Could not load owner dashboard.";
            showError(error);
        }
    }

    // ----------------------------------------
    // SIGN OUT
    // ----------------------------------------

    logoutButton?.addEventListener("click", () => {
        if (confirm("Are you sure you want to sign out?")) {
            app.logout();
        }
    });

    // ----------------------------------------
    // INITIAL LOAD
    // ----------------------------------------

    openTab("buckets");
});


