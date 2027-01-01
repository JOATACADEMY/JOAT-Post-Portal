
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

    function documentTypeLabel(type) {
        const labels = {
            question: "Examination Papers",
            assessment: "Assessment Sheets",
            attendance: "Attendance Sheets",
            prepared: "Online Examination Papers",
            marked: "Marked Examination Scripts",
            online_answers: "Completed Online Answers",
            behaviour: "Behaviour Records",
            report: "Student Report Cards"
        };
        return labels[type] || "Document";
    }

    function updateFileAccept() {
        const type = uploadForm?.elements.type.value;
        const input = uploadForm?.elements.files;
        if (!input) return;
        input.accept = ({
            question: ".pdf,application/pdf",
            assessment: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            attendance: ".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            prepared: ".html,text/html",
            marked: ".pdf,application/pdf"
        })[type] || ".pdf";
    }

    uploadForm?.elements.type.addEventListener("change", () => {
        if (uploadForm.elements.files) uploadForm.elements.files.value = "";
        updateFileAccept();
    });
    updateFileAccept();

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
    // Create a portable PDF from rendered pages and the learner's answer marks.
    // Pages are flattened to images so the answers remain visible in any PDF reader.
    async function exportAnsweredPdf(pdf, answers) {
        const encoder = new TextEncoder(), chunks = [], offsets = [0];
        let length = 0;
        const add = data => { const b = typeof data === "string" ? encoder.encode(data) : data; chunks.push(b); length += b.length; };
        const obj = (id, body) => { offsets[id] = length; add(`${id} 0 obj\n`); add(body); add("\nendobj\n"); };
        add("%PDF-1.4\n");
        const fieldMarks = Object.values(answers).flat().filter(m => m.fieldName);
        const fieldStart = 3 + pdf.numPages * 3;
        const formId = fieldStart + fieldMarks.length;
        obj(1, `<< /Type /Catalog /Pages 2 0 R /AcroForm ${formId} 0 R >>`);
        const ids = Array.from({length: pdf.numPages}, (_, i) => 3 + i * 3);
        obj(2, `<< /Type /Pages /Count ${pdf.numPages} /Kids [${ids.map(id => `${id} 0 R`).join(" ")}] >>`);
        for (let n = 1; n <= pdf.numPages; n++) {
            const page = await pdf.getPage(n), base = page.getViewport({scale: 1});
            const vp = page.getViewport({scale: 1.5});
            const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
            const ctx = c.getContext("2d", {alpha:false});
            await page.render({canvasContext:ctx, viewport:vp, annotationMode:0}).promise;
            drawAnswers(ctx, answers[n] || [], c.width, c.height);
            const blob = await new Promise(resolve => c.toBlob(resolve, "image/jpeg", .86));
            if (!blob) throw new Error("Could not prepare a PDF page.");
            const jpeg = new Uint8Array(await blob.arrayBuffer()), id = ids[n-1];
            const pageFields = (answers[n] || []).filter(m=>m.fieldName).map(m=>`${fieldStart+fieldMarks.indexOf(m)} 0 R`).join(" ");
            obj(id, `<< /Type /Page /Parent 2 0 R /Annots [${pageFields}] /MediaBox [0 0 ${base.width} ${base.height}] /Resources << /XObject << /Im ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`);
            offsets[id+1] = length; add(`${id+1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`); add(jpeg); add("\nendstream\nendobj\n");
            const stream = `q ${base.width} 0 0 ${base.height} 0 0 cm /Im Do Q`;
            obj(id+2, `<< /Length ${encoder.encode(stream).length} >>\nstream\n${stream}\nendstream`);
            c.width = c.height = 0;
        }
        // Keep named form values for JOAT ReportPro's PDF importer. The visible
        // answers are also painted onto each page for ordinary PDF readers.
        const hex = str => "FEFF" + Array.from(String(str)).map(c => {
            let out=""; for(let i=0;i<c.length;i++) out+=c.charCodeAt(i).toString(16).padStart(4,"0"); return out;
        }).join("");
        fieldMarks.forEach((m,i) => obj(fieldStart+i, `<< /Type /Annot /Subtype /Widget /FT /Tx /T <${hex(m.fieldName)}> /V <${hex(m.text)}> /Rect [0 0 0 0] /F 2 >>`));
        obj(formId, `<< /Fields [${fieldMarks.map((m,i)=>`${fieldStart+i} 0 R`).join(" ")}] >>`);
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
            if (mark.kind === "field") {
                const w=mark.w*width, h=mark.h*height;
                ctx.strokeRect(x,y,w,h); ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
                const fs=Math.max(8,Math.min(height*.015,h*.65));
                ctx.font=`${fs}px Arial, sans-serif`;ctx.textBaseline="top";
                const lines=String(mark.text||"").split("\n"); let yy=y+2;
                for(const line of lines){let row="";for(const word of line.split(/\s+/)){const next=row ? row+" "+word : word;if(row && ctx.measureText(next).width>w-4){ctx.fillText(row,x+2,yy);yy+=fs*1.2;row=word;}else row=next;}ctx.fillText(row,x+2,yy);yy+=fs*1.2;}
            } else if (mark.kind === "choice") {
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

    // Render only the public JOAT exam data. Never execute uploaded HTML.
    async function showOnlineExam(title, url, delivery) {
        const response = await fetch(url);
        if (!response.ok) throw new Error('Could not load examination.');
        const source = await response.text();
        const match = source.match(/<script type="application\/json" id="exam-data">([\s\S]*?)<\/script>/);
        if (!match) throw new Error('Invalid JOAT examination.');
        const exam = JSON.parse(match[1]);
        if (exam.format !== 'JOAT-EXAM-1' || !Array.isArray(exam.questions)) throw new Error('Invalid examination data.');
        viewTitle.textContent = title; viewContent.replaceChildren(); viewActions?.replaceChildren(); viewer.hidden = false;
        const root = document.createElement('div'); root.className = 'joat-online-exam'; viewContent.append(root);
        const add = (tag, value, parent=root) => { const n=document.createElement(tag); n.textContent=value; parent.append(n); return n; };
        add('h2', exam.title); add('p', `${exam.student_name} | ${exam.student_id} | ${exam.subject || ''}`);
        add('p', exam.instructions || '');
        const originalExamFilename = String(exam.original_exam_filename || title || '').trim();
        if (!originalExamFilename || !/\.html?$/i.test(originalExamFilename)) throw new Error('The original examination filename is missing or invalid.');
        const minutes = Math.max(1, Math.min(1440, Number(exam.duration_minutes)||60));
        const clock=add('p', `Time allowed: ${minutes} minutes`), status=add('p','');
        const key='joat-online-'+account.id+'-'+exam.exam_id+'-'+exam.student_id;
        let state={answers:{},deadline:0,finished:false}, timer, busy=false;
        try { const old=JSON.parse(localStorage.getItem(key)||'null'); if(old && old.answers) state=old; } catch(e) {}
        const persist=()=>{try{localStorage.setItem(key,JSON.stringify(state));}catch(e){}};
        const start=createButton('Start examination',()=>{ if(!state.deadline) state.deadline=Date.now()+minutes*60000; persist(); begin(); }); root.append(start);
        const body=add('div',''); body.hidden=true;
        const controls=[];
        for(const q of exam.questions){
            const section=add('section','',body); add('p',`Q${q.number}. ${q.prompt} (${q.marks} marks)`,section);
            if(q.type==='Multiple Choice'||q.type==='True / False'){
                const opts=q.type==='True / False'?['True','False']:(Array.isArray(q.options)?q.options:[]);
                opts.forEach((opt,i)=>{const label=add('label','',section), r=document.createElement('input'); r.type='radio';r.name='joat-q'+q.number;
                    const m=String(opt).match(/^\s*([A-H])\s*[.)-]/i);r.value=q.type==='True / False'?String(opt):(m?m[1].toUpperCase():String.fromCharCode(65+i));
                    r.checked=state.answers[q.number]===r.value; label.append(r,document.createTextNode(' '+opt));controls.push(r);
                    r.addEventListener('change',()=>{if(!state.finished && Date.now()<state.deadline){state.answers[q.number]=r.value;persist();}else lock();});});
            }else{const t=document.createElement('textarea');t.setAttribute('aria-label','Answer to question '+q.number);t.value=state.answers[q.number]||'';section.append(t);controls.push(t);
                t.addEventListener('input',()=>{if(!state.finished && Date.now()<state.deadline){state.answers[q.number]=t.value;persist();}else{t.value=state.answers[q.number]||'';lock();}});}
        }
        const finish=createButton('Complete examination',()=>{if(confirm('Complete examination? Answers will be locked.')) lock();});root.append(finish);
        const file=()=>new File([JSON.stringify({format:'JOAT-EXAM-1',exam_id:String(exam.exam_id),student_id:String(exam.student_id),student_name:String(exam.student_name || ''),original_exam_filename:originalExamFilename,source_delivery_id:String(delivery.id),answers:state.answers},null,2)],String(originalExamFilename).replace(/\.html?$/i,'')+'_answers.json',{type:'application/json'});
        const print=createButton('Save work as PDF / Print',()=>window.print());root.append(print);
        const send=createButton('Retry answer submission',async()=>submitAnswers());root.append(send);
        async function submitAnswers(){
            if(!delivery || busy || state.submitted) return;
            busy=true;send.disabled=true;status.textContent='Submitting completed answers securely…';
            try{
                if(!state.answersUploaded){
                    const f=file(),form=new FormData();form.set('action','upload');form.set('type','online_answers');form.set('targets',delivery.reference);form.append('files',f,f.name);
                    await uploadRequest(form);state.answersUploaded=true;persist();
                }
                await documentRequest('return',{delivery_id:delivery.id});
                state.submitted=true;persist();send.hidden=true;status.textContent='Your completed answers have been sent to the original teacher.';
                await refreshBuckets();
            }catch(e){showError(e);status.textContent='Submission is not yet confirmed. Check your connection and use Retry answer submission.';send.hidden=false;}
            finally{busy=false;send.disabled=false;}
        }
        function lock(){state.finished=true;clearInterval(timer);controls.forEach(c=>c.disabled=true);finish.hidden=true;print.hidden=false;send.hidden=!delivery || !!state.submitted;status.textContent=delivery?'Examination completed. Sending your answers…':'Examination completed.';persist();if(delivery && !state.submitted)submitAnswers();}
        function tick(){const left=Math.max(0,Math.ceil((state.deadline-Date.now())/1000));clock.textContent='Time remaining: '+Math.floor(left/60)+':'+String(left%60).padStart(2,'0');if(!left)lock();}
        function begin(){start.hidden=true;body.hidden=false;finish.hidden=false;print.hidden=false;send.hidden=true;if(state.finished){lock();return;}tick();if(!state.finished)timer=setInterval(tick,250);}
        finish.hidden=print.hidden=send.hidden=true;
        if(state.deadline)begin();
    }
    async function showDocument(title, url, delivery = null) {
        if (!viewer || !viewContent || !viewTitle) throw new Error("The in-app PDF viewer is unavailable.");
        viewTitle.textContent = title; viewContent.replaceChildren();
        if (viewActions) viewActions.replaceChildren();
        viewer.hidden = false;
        const status = document.createElement("p"); status.textContent = "Loading PDF…"; viewContent.append(status);
        try {
            const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.min.mjs");
            pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/pdf.worker.min.mjs";
            const response = await fetch(url, {credentials:"omit"});
            if (!response.ok) throw new Error(`PDF download failed (${response.status}).`);
            const pdf = await pdfjs.getDocument({data:await response.arrayBuffer()}).promise;
            const editable = !!delivery;
            let pageNumber = 1, scale = 1, mode = "read", busy = false, renderVersion = 0;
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
            sheet.append(canvas); stage.append(sheet);
            const controls = document.createElement("div"); controls.className="pdf-answer-controls";
            // Native HTML inputs work with phone keyboards and desktop browsers.
            // Store values under the exact PDF field names, not freehand marks.
            async function buildFields(page, vp) {
                controls.replaceChildren();
                const annotations = await page.getAnnotations({intent:"display"});
                if (!editable) return;
                const fields = annotations.filter(a=>a.fieldName && a.fieldType === "Tx" && a.rect);
                const heading=document.createElement("p");
                heading.textContent=fields.length ? "Type your answers below. They will be saved with the script." : "No editable JOAT answer fields found on this page.";
                controls.append(heading);
                for(const a of fields){
                    const name=a.fieldName, match=name.match(/_Q(\d+)$/);
                    const label=document.createElement("label"); label.className="pdf-field-label";
                    label.textContent=match ? `Question ${match[1]} answer` : name;
                    const input=document.createElement("textarea"); input.rows=(a.multiLine ? 4 : 1);
                    input.setAttribute("aria-label",label.textContent); input.placeholder="Type your answer";
                    let mark=(answers[pageNumber]||[]).find(m=>m.fieldName===name);
                    input.value=mark ? mark.text : (a.fieldValue || "");
                    const r=vp.convertToViewportRectangle(a.rect);
                    const x=Math.min(r[0],r[2])/vp.width, y=Math.min(r[1],r[3])/vp.height;
                    const w=Math.abs(r[2]-r[0])/vp.width, h=Math.abs(r[3]-r[1])/vp.height;
                    const n=pageNumber;
                    input.addEventListener("input",()=>{
                        const list=answers[n] ||= []; let m=list.find(v=>v.fieldName===name);
                        if(!m){m={kind:"field",fieldName:name,x,y,w,h,text:""};list.push(m);}
                        m.text=input.value;
                    });
                    label.append(input); controls.append(label);
                }
            }
            viewContent.replaceChildren(toolbar,stage,...(editable?[controls]:[]));
            async function renderPage(){
                const version=++renderVersion, n=pageNumber;
                const page=await pdf.getPage(n); if(version!==renderVersion)return;
                const base=page.getViewport({scale:1});
                const available=Math.max(200,stage.clientWidth-20);
                const vp=page.getViewport({scale:scale*available/base.width}), ratio=Math.min(window.devicePixelRatio||1,2);
                // Render offscreen to avoid overlapping PDF.js render tasks on rapid navigation.
                const tmp=document.createElement("canvas"); tmp.width=Math.floor(vp.width*ratio);tmp.height=Math.floor(vp.height*ratio);
                await page.render({canvasContext:tmp.getContext("2d",{alpha:false}),viewport:vp,annotationMode:0,transform:ratio===1?null:[ratio,0,0,ratio,0,0]}).promise;
                if(version!==renderVersion)return;
                canvas.width=tmp.width;canvas.height=tmp.height;canvas.getContext("2d").drawImage(tmp,0,0);
                sheet.style.width=`${vp.width}px`;sheet.style.height=`${vp.height}px`;
                if(editable) await buildFields(page,vp);
                pageLabel.textContent=`Page ${n} of ${pdf.numPages}`;previous.disabled=n<=1;next.disabled=n>=pdf.numPages;
            }
            if(editable && viewActions){
                const makeFile=async()=>{const blob=await exportAnsweredPdf(pdf,answers);if(blob.size>10*1024*1024)throw new Error("Completed PDF exceeds the 10 MiB upload limit.");return new File([blob],`Completed-${title}`,{type:"application/pdf"});};
                const save=createButton("Download completed PDF",async()=>{if(busy)return;busy=true;save.disabled=true;try{const file=await makeFile();const u=URL.createObjectURL(file);const a=document.createElement("a");a.href=u;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(u),60000);}catch(e){showError(e);}finally{busy=false;save.disabled=false;}});
                const send=createButton("Send completed script",async()=>{if(busy)return;busy=true;send.disabled=true;save.disabled=true;try{
                    const file=await makeFile(), form=new FormData();form.set("action","upload");form.set("type","marked");form.set("targets",delivery.reference);form.append("files",file,file.name);
                    await uploadRequest(form);await documentRequest("return",{delivery_id:delivery.id});closeViewer();await refreshBuckets();app.showMessage("Completed script sent to the original sender.","success");
                }catch(e){showError(e);}finally{busy=false;send.disabled=false;save.disabled=false;}});
                viewActions.append(save,send);
            }
            if(viewActions){
                const original=createButton("Download original PDF",()=>{const a=document.createElement("a");a.href=url;a.download=title||"document.pdf";a.click();});
                viewActions.append(original);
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
            `${documentTypeLabel(doc.document_type)} · ` +
            `${app.formatBytes(doc.size_bytes || 0)} Â· ` +
            `${direction === "incoming" ? "From: " : "To: "}` +
            `${other.account_name || other.reference_id || "Unknown account"}`;

        const status = document.createElement("p");
        status.textContent = `Status: ${item.status || "pending"}`;

        card.append(selectionLabel, heading, details, status);

        card.appendChild(createButton("View Document", async () => {
            const name = (doc.original_filename || "").toLowerCase();
            try {
                const result = await documentRequest("download", {
                    document_id: item.document_id
                });
                if (!result.url) throw new Error("No document link was returned.");
                if (name.endsWith(".html")) {
                    await showOnlineExam(doc.original_filename, result.url,
                        direction === "incoming" && ["question", "prepared"].includes(doc.document_type) && item.status !== "returned" && other.reference_id
                            ? {id:item.id, reference:other.reference_id} : null);
                } else if (name.endsWith(".json")) {
                    const a=document.createElement('a'); a.href=result.url; a.download=doc.original_filename; a.click();
                } else if (name.endsWith(".pdf")) {
                    await showDocument(doc.original_filename, result.url,
                        direction === "incoming" && ["question", "prepared"].includes(doc.document_type) && item.status !== "returned" && other.reference_id
                            ? {id:item.id, reference:other.reference_id} : null);
                } else if (name.endsWith(".xlsx")) {
                    await showExcelDocument(doc.original_filename, result.url);
                } else {
                    throw new Error("Unsupported document format.");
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
            const extensionMatches = {
                question: file => /\.pdf$/i.test(file.name),
                assessment: file => /\.xlsx$/i.test(file.name),
                attendance: file => /\.xlsx$/i.test(file.name),
                prepared: file => /\.html$/i.test(file.name),
                marked: file => /\.pdf$/i.test(file.name)
            };
            if (extensionMatches[type] && files.some(file => !extensionMatches[type](file))) {
                const messages = {
                    question: "Examination Papers must be PDF files.",
                    assessment: "Assessment Sheets must be Excel .xlsx files.",
                    attendance: "Attendance Sheets must be Excel .xlsx files.",
                    prepared: "Online Examination Papers must be HTML files.",
                    marked: "Marked Examination Scripts must be PDF files."
                };
                app.showMessage(messages[type] || "Unsupported file type.", "error");
                return;
            }

            if (
                (["marked", "report", "prepared"].includes(type)) &&
                files.length !== targets.length
            ) {
                app.showMessage(
                    type === "prepared"
                        ? "Select exactly one individual HTML examination paper per student, in the same order as the Reference IDs."
                        : "Select exactly one PDF per recipient.",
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


