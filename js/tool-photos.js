'use strict';
// Local AI-generated educational illustrations. No external photo service required.
(()=>{
const files={'Claw hammer':null,'Mallet':'mallet','Wood chisel':'wood-chisel','Jack plane':'bench-plane','Smoothing plane':'bench-plane','Try square':'try-square','Marking gauge':'marking-gauge','Panel saw':'handsaw','Crosscut saw':'handsaw','Rip saw':'handsaw','Bricklaying trowel':'bricklaying-trowel','Bolster chisel (boldster)':'bolster','Spirit level':'spirit-level','Plumb bob':'plumb-bob','Brick hammer':'brick-hammer','Hacksaw':'hacksaw','File':'file','Vernier caliper':'vernier-caliper','Micrometer':'micrometer'};
function show(host,name){host.replaceChildren();const file=files[name];if(!file){host.textContent='Illustration not yet available for this tool.';return;}const fig=document.createElement('figure'),img=document.createElement('img'),cap=document.createElement('figcaption');img.src='assets/workshop-ai/'+file+'.webp';img.alt='AI-generated example of '+name;img.style.cssText='max-width:100%;width:360px;height:auto;object-fit:contain;background:white;border-radius:10px';cap.textContent='AI-generated illustrative example — not a real photograph. Check tool details with your teacher.';img.onerror=()=>{img.hidden=true;cap.textContent='Illustration could not be loaded.';};fig.append(img,cap);host.append(fig);}
window.JOATToolPhotos={show,has:name=>!!files[name]};
})();
