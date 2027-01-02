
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
    const canPublishExams = isAdmin || account.can_publish_exams === true;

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
    const portalTitle = document.title;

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
        if (name === "exams") { loadStudentExams(); if (canPublishExams) loadTeacherExamResults(); }
        if (name === "admin" && isAdmin) loadAdminDashboard();
    }

    tabs.forEach(button => {
        button.addEventListener("click", () => {
            openTab(button.dataset.tab);
        });
    });

    // ----------------------------------------
    // ONLINE EXAMINATIONS (JOAT ReportPro)
    // ----------------------------------------

    const examPublishForm = document.getElementById("exam-publish-form");
    const examFilesInput = document.getElementById("exam-html-files");
    const examPublishButton = document.getElementById("exam-publish-button");
    const examPublishStatus = document.getElementById("exam-publish-status");
    const examStudentList = document.getElementById("exam-student-list");
    const examWorkspace = document.getElementById("exam-workspace");
    const examTeacherResults = document.getElementById("exam-teacher-results");
    let activeExamTimer = null;
    let activeExamAssignment = null;
    examPublishForm?.closest(".exam-panel")?.toggleAttribute("hidden", !canPublishExams);
    examTeacherResults?.closest(".exam-panel")?.toggleAttribute("hidden", !canPublishExams);

    const displayName = name => String(name || "Document").replace(/\.(html?|xlsx?|pdf)$/i, "");
    const examLockKey = id => `joat-exam-started:${account.id || account.account_id || account.reference_id || "student"}:${id}`;
    function examStarted(id) {
        try { return localStorage.getItem(examLockKey(id)) === "1"; } catch { return false; }
    }
    function lockExamStart(id) {
        try { localStorage.setItem(examLockKey(id), "1"); } catch { /* storage may be unavailable */ }
    }
    function examButton(label, handler, className = "") {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        if (className) button.className = className;
        button.addEventListener("click", handler);
        return button;
    }

    function readHtmlExam(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error(`Could not read ${file.name}.`));
            reader.onload = () => {
                try {
                    const parsed = new DOMParser().parseFromString(String(reader.result || ""), "text/html");
                    const data = parsed.getElementById("exam-data");
                    if (!data) throw new Error(`${file.name} does not contain ReportPro exam data.`);
                    const exam = JSON.parse(data.textContent || "{}");
                    if (exam.format !== "JOAT-EXAM-1" || !exam.exam_id || !exam.student_id || !Array.isArray(exam.questions)) {
                        throw new Error(`${file.name} is not a supported JOAT ReportPro examination paper.`);
                    }
                    resolve({ exam });
                } catch (error) { reject(error); }
            };
            reader.readAsText(file);
        });
    }

    examPublishForm?.addEventListener("submit", async event => {
        event.preventDefault();
        const files = Array.from(examFilesInput?.files || []);
        if (!files.length) return app.showMessage("Select the generated ReportPro HTML papers first.", "error");
        if (files.length > 100) return app.showMessage("A maximum of 100 student papers can be published at once.", "error");
        examPublishButton.disabled = true;
        examPublishStatus.textContent = "Reading and validating examination papers...";
        try {
            const papers = await Promise.all(files.map(readHtmlExam));
            const result = await documentRequest("online-exam-publish", { papers });
            examPublishStatus.textContent = `${result.published} student examination paper(s) published successfully.`;
            examFilesInput.value = "";
            app.showMessage("Examination papers published successfully.", "success");
            await loadTeacherExamResults();
            await loadStudentExams();
        } catch (error) {
            examPublishStatus.textContent = error.message || "Publishing failed.";
            showError(error);
        } finally { examPublishButton.disabled = false; }
    });

    function stopExamTimer() {
        if (activeExamTimer) clearInterval(activeExamTimer);
        activeExamTimer = null;
    }

    async function loadStudentExams() {
        if (!examStudentList) return;
        examStudentList.textContent = "Loading assigned examinations...";
        try {
            const result = await documentRequest("online-exam-list");
            examStudentList.replaceChildren();
            if (!(result.exams || []).length) {
                examStudentList.textContent = "No online examinations have been assigned to your account.";
                return;
            }
            result.exams.forEach(item => {
                const card = document.createElement("article");
                card.className = "document-card online-exam-card";
                const heading = document.createElement("h4");
                heading.textContent = item.title;
                const detail = document.createElement("p");
                detail.textContent = `${item.subject || "Subject not specified"} · ${item.student_reference} · ${item.duration_minutes} minutes`;
                const status = document.createElement("p");
                status.textContent = item.status === "submitted" ? `Submitted${item.submitted_at ? ` · ${new Date(item.submitted_at).toLocaleString()}` : ""}` : "Not yet submitted";
                const locked = item.status === "submitted" || examStarted(item.id);
                if (locked && item.status !== "submitted") status.textContent = "Started · Restart unavailable on this browser";
                const open = examButton(locked ? "Examination locked" : "Open examination", () => openStudentExam(item));
                open.disabled = locked;
                card.append(heading, detail, status, open);
                examStudentList.appendChild(card);
            });
        } catch (error) {
            examStudentList.textContent = "Could not load assigned examinations.";
            showError(error);
        }
    }

    async function openStudentExam(item) {
        if (examStarted(item.id)) { app.showMessage("This examination has already been started on this browser.", "error"); return; }
        stopExamTimer();
        examWorkspace.hidden = false;
        examWorkspace.textContent = "Loading examination...";
        try {
            const result = await documentRequest("online-exam-get", { assignment_id: item.id });
            const exam = result.exam.exam_payload;
            if (result.exam.status === "submitted") {
                examWorkspace.textContent = "This examination has already been submitted. Your answers have been received.";
                return;
            }
            activeExamAssignment = item;
            renderOnlineExam(exam, item.id);
        } catch (error) { examWorkspace.textContent = "Could not open this examination."; showError(error); }
    }

    function renderOnlineExam(exam, assignmentId) {
        examWorkspace.replaceChildren();
        const heading = document.createElement("h2"); heading.textContent = exam.title;
        const meta = document.createElement("p"); meta.textContent = `${exam.subject} · ${exam.student_name} · ${exam.student_id}`;
        const instructions = document.createElement("p"); instructions.textContent = exam.instructions || "Answer all questions.";
        const warning = document.createElement("p"); warning.className = "exam-notice"; warning.textContent = "Once you submit, you cannot change your answers. Do not close this page before submission.";
        const clock = document.createElement("p"); clock.className = "exam-clock"; clock.setAttribute("role", "timer");
        const start = examButton("Start Examination", () => begin());
        const questions = document.createElement("div"); questions.hidden = true;
        const submit = examButton("Submit Answers", () => finishAndSubmit()); submit.hidden = true;
        let deadline = 0; let started = false; let submitting = false;
        const fields = new Map();

        (exam.questions || []).forEach(q => {
            const section = document.createElement("section"); section.className = "exam-question";
            const prompt = document.createElement("p"); prompt.textContent = `Q${q.number}. ${q.prompt} (${q.marks} marks)`; section.appendChild(prompt);
            if (q.type === "Multiple Choice" || q.type === "True / False") {
                const options = q.type === "True / False" ? ["True", "False"] : (q.options || []);
                options.forEach((option, index) => {
                    const label = document.createElement("label"); label.className = "exam-option";
                    const radio = document.createElement("input"); radio.type = "radio"; radio.name = `question-${q.number}`;
                    const match = String(option).match(/^\s*([A-H])\s*[.)-]/i);
                    radio.value = q.type === "True / False" ? String(option) : (match ? match[1].toUpperCase() : String.fromCharCode(65 + index));
                    label.append(radio, document.createTextNode(` ${option}`)); section.appendChild(label);
                });
                fields.set(String(q.number), () => section.querySelector("input:checked")?.value || "");
            } else {
                const area = document.createElement("textarea"); area.rows = 4; area.maxLength = 12000; area.setAttribute("aria-label", `Answer to question ${q.number}`); section.appendChild(area);
                fields.set(String(q.number), () => area.value);
            }
            questions.appendChild(section);
        });

        function collectAnswers() { return Object.fromEntries([...fields.entries()].map(([number, read]) => [number, read()])); }
        function lockInputs() { questions.querySelectorAll("input,textarea").forEach(control => control.disabled = true); }
        function tick() {
            const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
            clock.textContent = `Time remaining: ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")}`;
            if (remaining <= 0) { stopExamTimer(); finishAndSubmit(); }
        }
        function begin() {
            if (started) return;
            started = true; lockExamStart(assignmentId); deadline = Date.now() + Number(exam.duration_minutes || 60) * 60000;
            start.hidden = true; questions.hidden = false; submit.hidden = false;
            tick(); activeExamTimer = setInterval(tick, 500);
        }
        async function finishAndSubmit() {
            if (submitting) return;
            if (!started) return app.showMessage("Start the examination before submitting.", "error");
            if (Date.now() < deadline && !confirm("Submit your answers now? You cannot change them after submission.")) return;
            submitting = true; stopExamTimer(); lockInputs(); submit.disabled = true; submit.textContent = "Submitting...";
            const answerPayload = { format: "JOAT-EXAM-1", exam_id: exam.exam_id, student_id: exam.student_id, answers: collectAnswers() };
            try {
                await documentRequest("online-exam-submit", { assignment_id: assignmentId, answer_payload: answerPayload });
                examWorkspace.textContent = "Your examination has been submitted successfully. Your answers are now available to your teacher in JOAT ReportPro.";
                app.showMessage("Examination submitted successfully.", "success");
                await loadStudentExams();
            } catch (error) {
                submitting = false; submit.disabled = false; submit.textContent = "Submit Answers";
                showError(error);
            }
        }
        clock.textContent = `Time allowed: ${exam.duration_minutes || 60} minutes`;
        examWorkspace.append(heading, meta, instructions, warning, clock, start, questions, submit);
    }

    function downloadJsonAnswer(assignment) {
        const payload = assignment.submission?.answer_payload;
        if (!payload) return;
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `JOAT_answers_${String(payload.student_id).replace(/[^a-z0-9_-]/gi, "_")}.json`;
        document.body.appendChild(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    async function loadTeacherExamResults() {
        if (!examTeacherResults) return;
        examTeacherResults.textContent = "Loading published papers...";
        try {
            const result = await documentRequest("online-exam-results");
            examTeacherResults.replaceChildren();
            if (!(result.assignments || []).length) {
                examTeacherResults.textContent = "You have not published any online examination papers yet.";
                return;
            }
            result.assignments.forEach(item => {
                const card = document.createElement("article"); card.className = "document-card online-exam-card";
                const heading = document.createElement("h4"); heading.textContent = `${item.title} — ${item.student_name}`;
                const detail = document.createElement("p"); detail.textContent = `${item.subject} · Student ID: ${item.student_reference} · ${item.status}`;
                card.append(heading, detail);
                if (item.submission?.answer_payload) {
                    const submitted = document.createElement("p"); submitted.textContent = `Submitted: ${new Date(item.submission.submitted_at).toLocaleString()}`;
                    card.append(submitted, examButton("Download JSON Answer for ReportPro", () => downloadJsonAnswer(item)));
                } else {
                    const pending = document.createElement("p"); pending.textContent = "Waiting for student submission."; card.appendChild(pending);
                }
                examTeacherResults.appendChild(card);
            });
        } catch (error) { examTeacherResults.textContent = "Could not load examination results."; showError(error); }
    }

    document.getElementById("exam-refresh")?.addEventListener("click", loadStudentExams);
    document.getElementById("exam-results-refresh")?.addEventListener("click", loadTeacherExamResults);

    // ----------------------------------------
    // DOCUMENT VIEWER
    // ----------------------------------------

    function closeViewer() {
        document.title = portalTitle;
        if (viewer) viewer.hidden = true;
        if (viewContent) viewContent.replaceChildren();
        if (viewActions) viewActions.replaceChildren();
    }

    // Edit a local workbook copy. Nothing is uploaded until the user sends it.
    async function showExcelDocument(title, url) {
        if (!viewer || !viewContent || !viewTitle || !window.XLSX) throw new Error("Excel viewer unavailable.");
        viewTitle.textContent = displayName(title);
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
    // Create a portable PDF from rendered pages and the learner's answer marks.
    // Pages are flattened to images so the answers remain visible in any PDF reader.
    async function exportAnsweredPdf(pdf, answers) {
        const encoder = new TextEncoder(), chunks = [], offsets = [0];
        let length = 0;
        const add = data => { const b = typeof data === "string" ? encoder.encode(data) : data; chunks.push(b); length += b.length; };
        const obj = (id, body) => { offsets[id] = length; add(`${id} 0 obj\n`); add(body); add("\nendobj\n"); };
        add("%PDF-1.4\n");
        obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
        const ids = Array.from({length: pdf.numPages}, (_, i) => 3 + i * 3);
        obj(2, `<< /Type /Pages /Count ${pdf.numPages} /Kids [${ids.map(id => `${id} 0 R`).join(" ")}] >>`);
        for (let n = 1; n <= pdf.numPages; n++) {
            const page = await pdf.getPage(n), base = page.getViewport({scale: 1});
            const vp = page.getViewport({scale: 1.5});
            const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
            const ctx = c.getContext("2d", {alpha:false});
            await page.render({canvasContext:ctx, viewport:vp}).promise;
            drawAnswers(ctx, answers[n] || [], c.width, c.height);
            const blob = await new Promise(resolve => c.toBlob(resolve, "image/jpeg", .86));
            if (!blob) throw new Error("Could not prepare a PDF page.");
            const jpeg = new Uint8Array(await blob.arrayBuffer()), id = ids[n-1];
            obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${base.width} ${base.height}] /Resources << /XObject << /Im ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`);
            offsets[id+1] = length; add(`${id+1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`); add(jpeg); add("\nendstream\nendobj\n");
            const stream = `q ${base.width} 0 0 ${base.height} 0 0 cm /Im Do Q`;
            obj(id+2, `<< /Length ${encoder.encode(stream).length} >>\nstream\n${stream}\nendstream`);
            c.width = c.height = 0;
        }
        const xref = length, count = offsets.length;
        add(`xref\n0 ${count}\n0000000000 65535 f \n`);
        for (let i=1;i<count;i++) add(`${String(offsets[i]).padStart(10,"0")} 00000 n \n`);
        add(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
        return new Blob(chunks, {type:"application/pdf"});
    }

    function drawAnswers(ctx, marks, width, height) {
        for (const mark of marks) {
            const x = mark.x * width, y = mark.y * height, size = width * .025;
            ctx.save(); ctx.fillStyle = "#1356b4"; ctx.strokeStyle = "#1356b4";
            ctx.lineWidth = Math.max(2, size * .12); ctx.lineCap = "round";
            if (mark.kind === "choice") {
                ctx.beginPath(); ctx.moveTo(x-size*.4,y); ctx.lineTo(x-size*.1,y+size*.35); ctx.lineTo(x+size*.55,y-size*.45); ctx.stroke();
            } else {
                ctx.font = `bold ${size}px Arial, sans-serif`; ctx.textBaseline = "middle";
                const textWidth = ctx.measureText(mark.text).width;
                ctx.fillStyle = "rgba(255,255,255,.9)"; ctx.fillRect(x-2,y-size*.6,textWidth+4,size*1.2);
                ctx.fillStyle = "#1356b4"; ctx.fillText(mark.text,x,y);
            }
            ctx.restore();
        }
    }

    async function showHtmlDocument(title, url) {
        if (!viewer || !viewContent || !viewTitle) {
            throw new Error("The HTML viewer is unavailable.");
        }

        viewTitle.textContent = displayName(title || "Examination");
        viewContent.replaceChildren();
        if (viewActions) viewActions.replaceChildren();

        const note = document.createElement("p");
        note.textContent = "Loading HTML examination...";
        const frame = document.createElement("iframe");
        frame.title = title || "HTML examination question paper";

        // Keep uploaded HTML isolated from the portal. Scripts are required by
        // ReportPro examination papers; downloads and the print dialog are
        // required for students to save their answer JSON or print to PDF.
        // Do not add allow-same-origin: uploaded HTML must not access the
        // portal's DOM, cookies, or authenticated storage.
        frame.setAttribute("sandbox", "allow-scripts allow-modals allow-downloads");
        frame.referrerPolicy = "no-referrer";
        frame.style.width = "100%";
        frame.style.minHeight = "75vh";
        frame.style.border = "1px solid #d5dce5";
        frame.style.background = "#fff";

        viewContent.append(note, frame);
        viewer.hidden = false;

        try {
            // Some older uploaded objects were stored with text/plain or
            // application/octet-stream metadata. Navigating the iframe
            // directly then displays the HTML source instead of rendering
            // the examination. Fetch the bytes and place the source in
            // srcdoc, which is parsed as HTML regardless of Storage metadata.
            const response = await fetch(url, {
                method: "GET",
                credentials: "omit",
                referrerPolicy: "no-referrer"
            });
            if (!response.ok) {
                throw new Error(`The examination file could not be loaded (HTTP ${response.status}).`);
            }

            const html = await response.text();
            if (!html.trim()) {
                throw new Error("The examination file is empty.");
            }
            if (html.length > 12 * 1024 * 1024) {
                throw new Error("The HTML examination is too large to preview (maximum 12 MiB).");
            }

            // Setting srcdoc forces HTML parsing even if the object metadata
            // incorrectly labels the file as plain text.
            // Remove the ReportPro legacy marking-export control from the displayed paper.
            // The isolated document cannot access the portal. This guard also handles
            // controls inserted by the paper's own scripts after initial load.
            const parsed = new DOMParser().parseFromString(html, "text/html");
            const paperTitle = displayName(title);
            // Browser print-to-PDF commonly derives its suggested name from the top-level title.
            document.title = paperTitle;
            parsed.title = paperTitle;
            const guard = parsed.createElement("script");
            guard.textContent = `(() => {
                const match = el => /save\\s+(?:answers?\\s+)?for\\s+mark(?:ing|s)/i.test((el.textContent || "") + " " + (el.value || ""));
                const clean = () => document.querySelectorAll("button, input[type=button], input[type=submit], a").forEach(el => { if (match(el)) el.remove(); });
                document.addEventListener("click", e => { const el = e.target.closest && e.target.closest("button,input,a"); if (el && match(el)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
                new MutationObserver(clean).observe(document.documentElement, {childList:true,subtree:true});
                document.addEventListener("DOMContentLoaded", () => {
                    clean();
                    const print = document.createElement("button");
                    print.type = "button"; print.textContent = "Save as PDF";
                    print.style.cssText = "margin:12px;padding:10px 18px;cursor:pointer";
                    const style = document.createElement("style"); style.textContent = "@media print { .joat-pdf-control { display:none !important; } }";
                    document.head.appendChild(style); print.className = "joat-pdf-control";
                    print.addEventListener("click", () => { document.title = ${JSON.stringify(paperTitle).replace(/</g, "\\u003c")}; window.print(); });
                    document.body.prepend(print);
                }); clean();
            })();`;
            parsed.head.prepend(guard);
            frame.srcdoc = "<!doctype html>" + parsed.documentElement.outerHTML;
            note.textContent = "Examination paper";
        } catch (error) {
            frame.remove();
            note.textContent = `Unable to display this HTML examination. ${error.message || "Please check your connection and try again."}`;
            note.className = "pdf-error";
            throw error;
        }
    }

    async function showDocument(title, url, delivery = null) {
        if (!viewer || !viewContent || !viewTitle) throw new Error("The in-app PDF viewer is unavailable.");
        viewTitle.textContent = displayName(title); viewContent.replaceChildren();
        if (viewActions) viewActions.replaceChildren();
        viewer.hidden = false;
        const status = document.createElement("p"); status.textContent = "Loading PDF…"; viewContent.append(status);
        try {
            const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");
            pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
            const response = await fetch(url, {credentials:"omit"});
            if (!response.ok) throw new Error(`PDF download failed (${response.status}).`);
            const pdf = await pdfjs.getDocument({data:await response.arrayBuffer()}).promise;
            const editable = !!delivery;
            let pageNumber = 1, scale = 1.15, mode = "read", busy = false, renderVersion = 0;
            const answers = {}, toolbar = document.createElement("div"); toolbar.className = "pdf-toolbar";
            const previous = createButton("Previous", () => { if(pageNumber>1){pageNumber--; renderPage();} });
            const next = createButton("Next", () => { if(pageNumber<pdf.numPages){pageNumber++; renderPage();} });
            const zoomOut = createButton("−", () => { scale=Math.max(.5,scale-.15); renderPage(); });
            const zoomIn = createButton("+", () => { scale=Math.min(3,scale+.15); renderPage(); });
            const pageLabel = document.createElement("span"); pageLabel.className="pdf-page-label";
            toolbar.append(previous,pageLabel,next,zoomOut,zoomIn);
            const stage = document.createElement("div"); stage.className="pdf-page-stage";
            const sheet = document.createElement("div"); sheet.className="pdf-answer-sheet";
            const canvas = document.createElement("canvas"); canvas.className="pdf-page-canvas";
            const overlay = document.createElement("canvas"); overlay.className="pdf-answer-overlay";
            overlay.setAttribute("aria-label","Tap the page to place an answer");
            sheet.append(canvas,overlay); stage.append(sheet);
            const controls = document.createElement("div"); controls.className="pdf-answer-controls";
            const instruction = document.createElement("p");
            const textInput = document.createElement("input"); textInput.type="text"; textInput.placeholder="Type your answer first"; textInput.maxLength=250;
            const modeButtons = [];
            function setMode(value) {
                mode=value; textInput.hidden=value!=="text";
                modeButtons.forEach(([b,m]) => b.setAttribute("aria-pressed",String(m===value)));
                overlay.style.pointerEvents=value==="read"?"none":"auto";
                instruction.textContent = value==="choice" ? "Tap the best option on the page to place a tick." : value==="text" ? "Type your answer, then tap the blank space on the page." : "Read the page. Select an answer tool to write on it.";
            }
            function redraw() {
                const ctx=overlay.getContext("2d"); ctx.clearRect(0,0,overlay.width,overlay.height);
                drawAnswers(ctx,answers[pageNumber]||[],overlay.width,overlay.height);
            }
            overlay.addEventListener("click", e => {
                if (!editable || mode==="read" || busy) return;
                const r=overlay.getBoundingClientRect(); if(!r.width||!r.height)return;
                if(mode==="text" && !textInput.value.trim()){instruction.textContent="Enter an answer in the text box first.";textInput.focus();return;}
                (answers[pageNumber] ||= []).push({kind:mode,x:(e.clientX-r.left)/r.width,y:(e.clientY-r.top)/r.height,text:mode==="text"?textInput.value.trim():""});
                if(mode==="text")textInput.value=""; redraw();
            });
            if(editable){
                for(const [label,value] of [["Read","read"],["Select option ✓","choice"],["Fill in answer","text"]]){
                    const b=createButton(label,()=>setMode(value)); modeButtons.push([b,value]); controls.append(b);
                }
                controls.append(createButton("Undo last answer",()=>{(answers[pageNumber]||[]).pop();redraw();}),instruction,textInput);
                setMode("read");
            }
            viewContent.replaceChildren(toolbar,...(editable?[controls]:[]),stage);
            async function renderPage(){
                const version=++renderVersion, n=pageNumber;
                const page=await pdf.getPage(n); if(version!==renderVersion)return;
                const vp=page.getViewport({scale}), ratio=Math.min(window.devicePixelRatio||1,2);
                // Render offscreen to avoid overlapping PDF.js render tasks on rapid navigation.
                const tmp=document.createElement("canvas"); tmp.width=Math.floor(vp.width*ratio);tmp.height=Math.floor(vp.height*ratio);
                await page.render({canvasContext:tmp.getContext("2d",{alpha:false}),viewport:vp,transform:ratio===1?null:[ratio,0,0,ratio,0,0]}).promise;
                if(version!==renderVersion)return;
                canvas.width=tmp.width;canvas.height=tmp.height;canvas.getContext("2d").drawImage(tmp,0,0);
                sheet.style.width=`${vp.width}px`;sheet.style.height=`${vp.height}px`;
                overlay.width=canvas.width;overlay.height=canvas.height;redraw();
                pageLabel.textContent=`Page ${n} of ${pdf.numPages}`;previous.disabled=n<=1;next.disabled=n>=pdf.numPages;
            }
            if(editable && viewActions){
                const makeFile=async()=>{const blob=await exportAnsweredPdf(pdf,answers);if(blob.size>10*1024*1024)throw new Error("Completed PDF exceeds the 10 MiB upload limit.");return new File([blob],title,{type:"application/pdf"});};
                const save=createButton("Download completed PDF",async()=>{if(busy)return;busy=true;save.disabled=true;try{const file=await makeFile();const u=URL.createObjectURL(file);const a=document.createElement("a");a.href=u;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);}catch(e){showError(e);}finally{busy=false;save.disabled=false;}});
                const send=createButton("Send completed script",async()=>{if(busy)return;busy=true;send.disabled=true;save.disabled=true;try{
                    const file=await makeFile(), form=new FormData();form.set("action","upload");form.set("type","marked");form.set("targets",delivery.reference);form.append("files",file,file.name);
                    await uploadRequest(form);await documentRequest("return",{delivery_id:delivery.id});closeViewer();await refreshBuckets();app.showMessage("Completed script sent to the original sender.","success");
                }catch(e){showError(e);}finally{busy=false;send.disabled=false;save.disabled=false;}});
                viewActions.append(save,send);
            }
            await renderPage();
        } catch(error){
            viewContent.replaceChildren(); if(viewActions)viewActions.replaceChildren();
            const message=document.createElement("p");message.className="pdf-error";message.textContent=`This PDF could not be displayed. ${error.message||"Please try again."}`;
            viewContent.append(message,createButton("Download PDF",()=>{const a=document.createElement("a");a.href=url;a.download=title||"document.pdf";a.click();}));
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

    async function downloadSelected(direction, button, status) {
        const selected = getSelections(direction);
        if (!selected.length) { status.textContent = "Select at least one document first."; return; }
        button.disabled = true;
        let downloaded = 0, skipped = 0, failed = 0;
        let folder = null;
        try {
            const eligible = selected.some(input => { const info = documentDownloadInfo.get(input.closest("article")); return info && /\.(pdf|xlsx?)$/i.test(info.filename); });
            if (!eligible) { status.textContent = "No downloadable PDF or Excel documents selected."; return; }
            if (typeof window.showDirectoryPicker === "function" && window.isSecureContext) {
                try { folder = await window.showDirectoryPicker({ mode: "readwrite" }); }
                catch (error) { if (error.name === "AbortError") { status.textContent = "Download cancelled."; return; } throw error; }
            } else { status.textContent = "Your browser controls the download folder."; }
            for (const input of selected) {
                const card = input.closest("article");
                const info = card && documentDownloadInfo.get(card);
                if (!info || !/\.(pdf|xlsx?)$/i.test(info.filename)) { skipped++; continue; }
                try {
                    status.textContent = `Preparing ${displayName(info.filename)}…`;
                    const result = await documentRequest("download", { document_id: info.id });
                    if (!result.url) throw new Error("No download link was returned.");
                    const response = await fetch(result.url, {credentials:"omit"});
                    if (!response.ok) throw new Error("Download failed.");
                    const blob = await response.blob();
                    if (folder) {
                        const safeName = info.filename.replace(/[\\/:*?"<>|]/g, "_");
                        let candidate = safeName, suffix = 1;
                        const dot = safeName.lastIndexOf(".");
                        while (true) {
                            try { await folder.getFileHandle(candidate); }
                            catch (error) { if (error.name === "NotFoundError") break; throw error; }
                            candidate = `${safeName.slice(0, dot)} (${suffix++})${safeName.slice(dot)}`;
                        }
                        const handle = await folder.getFileHandle(candidate, { create: true });
                        const writer = await handle.createWritable();
                        await writer.write(blob); await writer.close(); downloaded++; continue;
                    }
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement("a"); link.href = url; link.download = info.filename;
                    document.body.appendChild(link); link.click(); link.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 60000); downloaded++;
                } catch { failed++; }
            }
            status.textContent = `${downloaded} download(s) requested; ${skipped} unsupported skipped; ${failed} failed.`;
        } catch (error) { status.textContent = `Download could not start: ${error.message || "Folder access denied."}`; } finally { button.disabled = false; }
    }
    const documentDownloadInfo = new WeakMap();
    for (const direction of ["incoming", "outgoing"]) {
        const container = direction === "incoming" ? incoming : outgoing;
        const toolbar = container?.previousElementSibling;
        if (!toolbar) continue;
        const status = document.createElement("p"); status.setAttribute("role", "status"); status.className = "muted";
        const button = createButton("Download Selected", () => downloadSelected(direction, button, status));
        toolbar.appendChild(button); toolbar.insertAdjacentElement("afterend", status);
    }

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
        documentDownloadInfo.set(card, { id: item.document_id, filename: doc.original_filename || "" });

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
        heading.textContent = displayName(doc.original_filename);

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
                if (name.endsWith(".html") || name.endsWith(".htm")) {
                    await showHtmlDocument(doc.original_filename, result.url);
                } else if (name.endsWith(".pdf")) {
                    await showDocument(doc.original_filename, result.url, direction === "incoming" && ["question", "prepared"].includes(doc.document_type) && item.status !== "returned" && other.reference_id ? {id:item.id, reference:other.reference_id} : null);
                } else if (name.endsWith(".xlsx")) {
                    await showExcelDocument(doc.original_filename, result.url);
                } else {
                    throw new Error("Only HTML, PDF and XLSX documents can be viewed.");
                }
            } catch (error) {
                closeViewer();
                showError(error);
            }
        }));
        // Downloads are performed only through the checked-selection toolbar.
        const localStatus = document.createElement("p");
        localStatus.className = "muted";
        localStatus.setAttribute("role", "status");
        card.appendChild(localStatus);
        selection.addEventListener("change", () => {
            localStatus.textContent = selection.checked ? "Selected for download or other actions." : "";
        });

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

            const receipts = document.getElementById("sent-receipt-list");
            if (receipts) {
                receipts.replaceChildren();
                const deliveries = sent.documents || [];
                if (!deliveries.length) receipts.textContent = "No active sent deliveries.";
                for (const delivery of deliveries) {
                    const row = document.createElement("p");
                    const recipient = delivery.other_account || {};
                    const name = recipient.account_name || "Recipient";
                    const reference = recipient.reference_id ? ` (${recipient.reference_id})` : "";
                    row.textContent = `${name}${reference} — ${displayName(delivery.document?.original_filename)} — ${delivery.status || "pending"}`;
                    receipts.appendChild(row);
                }
            }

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
        const typeSelect = uploadForm.elements.type;
        const fileInput = uploadForm.elements.files;
        const formatHint = document.getElementById("file-format-hint");
        function updateAcceptedUploadFormat() {
            const type = typeSelect.value;
            if (type === "question") {
                fileInput.accept = ".html,.htm,text/html";
                if (formatHint) formatHint.textContent = "Examination questions: select HTML files (.html or .htm).";
            } else if (["attendance", "assessment", "behaviour"].includes(type)) {
                fileInput.accept = ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
                if (formatHint) formatHint.textContent = "Attendance, assessment and behaviour sheets: select Excel .xlsx files.";
            } else {
                fileInput.accept = ".pdf,application/pdf";
                if (formatHint) formatHint.textContent = "Prepared examinations, marked scripts and student report cards: select PDF files.";
            }
        }
        typeSelect.addEventListener("change", updateAcceptedUploadFormat);
        updateAcceptedUploadFormat();

        // Editable pairing: rebuild whenever the selected files or IDs change.
        const mapping = document.getElementById("mapping");
        const confirmed = uploadForm.elements.confirmed;
        const sendButton = uploadForm.querySelector('[type="submit"]');
        let pairing = null;
        let pairingSignature = "";
        let pairingMode = "individual";

        function selection() {
            return {
                files: Array.from(fileInput.files || []),
                targets: String(uploadForm.elements.targets.value || "")
                    .split(/\r?\n/).map(v => v.trim()).filter(Boolean)
            };
        }
        function signature(files, targets) {
            return JSON.stringify([typeSelect.value, targets, files.map(f => [f.name, f.size, f.lastModified])]);
        }
        function renderPairing(force = false) {
            if (!mapping) return;
            const {files, targets} = selection();
            const sig = signature(files, targets);
            if (!force && sig === pairingSignature) return;
            pairingSignature = sig;
            pairing = null;
            confirmed.checked = false;
            mapping.replaceChildren();
            if (!files.length || !targets.length) return;
            const heading = document.createElement("h3");
            heading.textContent = "Document Pairing";
            mapping.append(heading);
            if (targets.length > 30 || new Set(targets).size !== targets.length) {
                mapping.append("Enter up to 30 unique recipient Reference IDs.");
                return;
            }
            const controls = document.createElement("div");
            controls.className = "form-actions";
            const select = document.createElement("select");
            select.setAttribute("aria-label", "Pairing mode");
            const modes = [
                ["individual", "One file to each recipient"],
                ["all", "All files to every recipient"],
                ["custom", "Custom pairing"]
            ];
            for (const [value, label] of modes) {
                const option = document.createElement("option");
                option.value = value; option.textContent = label;
                if (value === "individual" && files.length !== targets.length) option.disabled = true;
                select.append(option);
            }
            pairingMode = files.length === targets.length ? "individual" : "all";
            select.value = pairingMode;
            controls.append(select); mapping.append(controls);
            const details = document.createElement("div");
            mapping.append(details);
            function draw() {
                confirmed.checked = false;
                pairing = files.map((_, i) => targets.map((_, j) =>
                    pairingMode === "all" || (pairingMode === "individual" && i === j)));
                details.replaceChildren();
                const hint = document.createElement("p");
                hint.textContent = pairingMode === "custom"
                    ? "Tick each recipient who should receive each file."
                    : pairingMode === "individual"
                    ? "Files and recipients are paired in the displayed order."
                    : "Every recipient will receive every selected file.";
                details.append(hint);
                files.forEach((file, i) => {
                    const section = document.createElement("fieldset");
                    const legend = document.createElement("legend");
                    legend.textContent = `File ${i + 1}: ${file.name}`;
                    section.append(legend);
                    targets.forEach((target, j) => {
                        const label = document.createElement("label");
                        const tick = document.createElement("input");
                        tick.type = "checkbox"; tick.checked = pairing[i][j];
                        tick.disabled = pairingMode !== "custom";
                        tick.addEventListener("change", () => {
                            pairing[i][j] = tick.checked; confirmed.checked = false;
                        });
                        label.append(tick, document.createTextNode(` ${target}`));
                        section.append(label);
                    });
                    details.append(section);
                });
            }
            select.addEventListener("change", () => { pairingMode = select.value; draw(); });
            draw();
        }
        fileInput.addEventListener("change", () => renderPairing());
        uploadForm.elements.targets.addEventListener("input", () => renderPairing());
        typeSelect.addEventListener("change", () => renderPairing());
        document.getElementById("preview")?.addEventListener("click", () => renderPairing());
        uploadForm.addEventListener("reset", () => {
            pairing = null; pairingSignature = "";
            if (mapping) mapping.replaceChildren();
        });

        uploadForm.addEventListener("submit", async event => {
            event.preventDefault();
            if (!uploadForm.reportValidity()) return;
            const {files: selectedFiles, targets} = selection();
            if (!selectedFiles.length || !targets.length || targets.length > 30 ||
                new Set(targets).size !== targets.length) {
                app.showMessage("Select documents and enter up to 30 unique recipient IDs.", "error"); return;
            }
            if (!pairing || signature(selectedFiles, targets) !== pairingSignature) {
                renderPairing(); app.showMessage("Review the pairing and confirm it before sending.", "error"); return;
            }
            if (pairing.some(row => !row.some(Boolean)) ||
                targets.some((_, j) => !pairing.some(row => row[j]))) {
                app.showMessage("Assign every file and every recipient at least once.", "error"); return;
            }
            const type = typeSelect.value;
            const extensions = type === "question" ? [".html", ".htm"] :
                ["attendance", "assessment", "behaviour"].includes(type) ? [".xlsx"] : [".pdf"];
            if (selectedFiles.some(f => !extensions.some(ext => f.name.toLowerCase().endsWith(ext)))) {
                app.showMessage(`Select the correct file format: ${extensions.join(" or ")}.`, "error"); return;
            }
            if (selectedFiles.some(f => f.size > 10 * 1024 * 1024) ||
                selectedFiles.reduce((sum, f) => sum + f.size, 0) > 20 * 1024 * 1024) {
                app.showMessage("Maximum 10 MiB per file and 20 MiB per batch.", "error"); return;
            }
            const form = new FormData(uploadForm);
            form.set("action", "upload");
            form.set("pairing", JSON.stringify(pairing.map(row =>
                row.flatMap((checked, j) => checked ? [j] : []))));
            const resetButton = uploadForm.querySelector('[type="reset"]');
            if (sendButton) sendButton.disabled = true;
            if (resetButton) resetButton.disabled = true;
            try {
                const result = await uploadRequest(form);
                uploadForm.reset();
                await refreshBuckets();
                app.showMessage(`Successfully sent ${result.document_count} document(s) to ${result.recipient_count} recipient(s).`, "success");
            } catch (error) { showError(error); }
            finally {
                if (sendButton) sendButton.disabled = false;
                if (resetButton) resetButton.disabled = false;
            }
        });
    }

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
            targets.dispatchEvent(new Event("input", { bubbles: true }));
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


