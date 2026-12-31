'use strict';
// Workshop vocabulary: names and purposes only; no operating instructions.
(()=>{
const catalog={
'Woodwork':`Claw hammer|Driving and removing nails
Mallet|Striking a chisel without a steel hammer
Wood chisel|Shaping and cutting wood joints
Gouge|Carving curved recesses
Jack plane|Flattening and smoothing timber
Smoothing plane|Finishing a timber surface
Try square|Checking right angles
Sliding bevel|Marking and transferring angles
Marking gauge|Marking lines parallel to an edge
Mortise gauge|Marking two parallel mortise lines
Marking knife|Scoring layout lines on wood
Tenon saw|Cutting small straight joints
Rip saw|Cutting along the grain
Crosscut saw|Cutting across the grain
Coping saw|Cutting curved outlines
Bow saw|Cutting timber with a framed blade
Panel saw|Cutting timber panels
Brace and bit|Drilling holes in timber
Hand drill|Making holes in timber
Countersink bit|Making a recess for a screw head
Auger bit|Boring holes in wood
Sash clamp|Holding wide assemblies together
G clamp|Holding work against a bench
Bench vice|Holding timber at a workbench
Rasp|Rough shaping of wood
File|Smoothing shaped edges
Sandpaper|Finishing timber surfaces
Ruler|Measuring short lengths
Tape measure|Measuring longer lengths
Pencil|Marking layout lines
Pin punch|Setting small nail heads below a surface
Spokeshave|Shaping curved timber edges
Cabinet scraper|Finishing fine timber surfaces
Winding sticks|Checking timber for twist
Combination square|Checking and marking angles and depth
Dovetail saw|Cutting fine dovetail joints
Fret saw|Cutting intricate internal curves
Router plane|Cleaning the bottom of a groove
Rebate plane|Cutting a recess along an edge
Cordless drill|Drilling and driving screws
Jigsaw|Cutting curved shapes in sheet material
Circular saw|Making straight cuts in timber
Band saw|Cutting timber with a continuous blade
Wood lathe|Shaping rotating timber
Drill press|Making controlled vertical holes
Dust mask|Reducing inhalation of wood dust
Safety goggles|Protecting the eyes` ,
'Blockwork':`Bricklaying trowel|Spreading mortar and laying blocks
Pointing trowel|Finishing mortar joints
Bolster chisel (boldster)|Cutting masonry units
Spirit level|Checking horizontal and vertical alignment
Plumb bob|Checking vertical alignment
Mason’s line|Guiding straight courses of blocks
Line pins|Securing a mason’s line
Line blocks|Supporting a line at corners
Mason’s square|Checking right-angle corners
Straightedge|Checking the flatness of a wall
Brick hammer|Trimming masonry units
Club hammer|Striking a masonry chisel
Mortar board|Holding a small supply of mortar
Mortar pan|Holding or mixing mortar
Shovel|Moving and mixing mortar materials
Gauge rod|Checking the height of courses
Measuring tape|Measuring wall dimensions
Jointing tool|Finishing mortar joints
Bucket|Carrying water or mortar
Wheelbarrow|Transporting blocks and materials
Sieve|Separating coarse particles from sand
Masonry brush|Cleaning loose mortar and dust
Scraper|Removing unwanted mortar deposits
Masonry saw|Cutting masonry units
Masonry drill bit|Making holes in masonry
Hawk|Holding mortar for finishing work
Float|Finishing plastered surfaces
Tamping rod|Compacting material in a small area
Hard hat|Protecting the head on site
Safety boots|Protecting feet on site
Work gloves|Protecting hands during handling
Safety goggles|Protecting eyes from debris`,
'Metalwork':`Ball-peen hammer|Shaping metal and forming rivets
Mallet|Shaping metal with a softer striking face
Cold chisel|Cutting or chipping metal
Hacksaw|Cutting metal stock
Bench vice|Holding metal securely
Engineer’s square|Checking right angles on metal
Steel rule|Measuring metal workpieces
Scriber|Marking fine lines on metal
Centre punch|Marking the centre of a hole
Prick punch|Making small layout marks
Dividers|Marking circles and arcs
Odd-leg caliper|Scribing parallel lines near an edge
Vernier caliper|Measuring internal and external dimensions
Micrometer|Measuring small dimensions precisely
Feeler gauge|Measuring narrow gaps
Thread pitch gauge|Checking thread pitch
Tap|Cutting internal threads
Die|Cutting external threads
Tap wrench|Holding a tap
Die stock|Holding a die
Flat file|Finishing flat metal surfaces
Round file|Finishing circular openings
Half-round file|Finishing flat and curved surfaces
Triangular file|Finishing corners and grooves
Square file|Finishing square openings
Reamer|Finishing a drilled hole to size
Countersink|Chamfering the mouth of a hole
Hand drill|Drilling holes in metal
Drill press|Making controlled drilled holes
Tin snips|Cutting thin sheet metal
Hemming pliers|Folding sheet metal edges
Rivet gun|Setting rivets
Pop rivet|Joining sheet materials
Anvil|Supporting metal during shaping
Ball stake|Supporting curved sheet-metal work
Sheet-metal brake|Bending sheet metal
Metal shear|Cutting sheet metal
Bench grinder|Grinding and finishing metal
Angle grinder|Cutting and grinding metal
Welding helmet|Protecting the face and eyes during welding
Welding gloves|Protecting hands from heat and sparks
Welding screen|Shielding nearby people from welding light
Chipping hammer|Removing slag from a weld
Wire brush|Cleaning metal surfaces
Hearing protection|Reducing exposure to loud noise
Safety goggles|Protecting eyes from particles`};
const entries=Object.fromEntries(Object.entries(catalog).map(([k,v])=>[k,v.split('\n').map(s=>{let [name,purpose]=s.split('|');return {name,purpose};})]));
const $=id=>document.getElementById(id),shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
const catalogue=$('toolCatalogue');
for(const [trade,items] of Object.entries(entries)){const h=document.createElement('h4');h.textContent=trade;catalogue.append(h);const dl=document.createElement('dl');for(const item of items){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=item.name;dd.textContent=item.purpose;const btn=document.createElement('button');btn.type='button';btn.textContent='View tool illustration';const photos=document.createElement('div');photos.className='tool-photos';photos.hidden=true;btn.onclick=()=>{photos.hidden=!photos.hidden;btn.textContent=photos.hidden?'View tool illustration':'Hide illustration';if(!photos.hidden)window.JOATToolPhotos?.show(photos,item.name);};dd.append(document.createElement('br'),btn,photos);dl.append(dt,dd);}catalogue.append(dl);}
let timerId,round=[],i=0,correct=0,locked=false,deadline=0;
function stop(){clearInterval(timerId);locked=true;}
function finish(){stop();$('toolQuestion').textContent='Round complete';$('toolAnswers').replaceChildren();$('toolFeedback').textContent=`Final score: ${correct*5}/100. Start another round to practise.`;window.JOATSound?.sound('finish');}
function stats(){let t=Math.max(0,Math.ceil((deadline-Date.now())/1000));$('toolStats').textContent=`Question ${Math.min(i+1,20)}/20 · Score ${correct*5}/100 · Time ${t}s`;if(!t)finish();}
function next(){if(i>=20){finish();return;}locked=false;let q=round[i];$('toolQuestion').textContent=`Which tool is used for: ${q.purpose.toLowerCase()}?`;$('toolAnswers').replaceChildren();const photo=document.createElement('button');photo.type='button';photo.textContent='Illustration study hint (no point for this question)';const area=document.createElement('div');area.className='tool-photos';area.hidden=true;let hinted=false;photo.onclick=()=>{area.hidden=!area.hidden;if(!area.hidden){hinted=true;window.JOATToolPhotos?.show(area,q.name);}};$('toolAnswers').append(photo,area);for(const a of q.options){let b=document.createElement('button');b.type='button';b.textContent=a.name;b.onclick=()=>{if(locked)return;locked=true;let ok=a.name===q.name;if(ok&&!hinted)correct++;window.JOATSound?.sound(ok?'correct':'wrong');$('toolFeedback').textContent=ok?'Correct!':`Correct answer: ${q.name}`;i++;next();};$('toolAnswers').append(b);}stats();}
function start(){stop();panel('tools');let field=$('toolTrade').value,all=field==='All trades'?Object.values(entries).flat():entries[field];let unique=[...new Map(all.map(x=>[x.name,x])).values()];round=shuffle(unique).slice(0,20).map(q=>({...q,options:shuffle([q,...shuffle(unique.filter(x=>x.name!==q.name&&x.purpose!==q.purpose)).slice(0,3)])}));i=correct=0;$('toolFeedback').textContent='Choose the correct tool name.';deadline=Date.now()+[180,150,120][+$('difficulty').value]*1000;next();timerId=setInterval(stats,250);}
$('toolGame').onclick=start;$('restartTools').onclick=start;$('toolTrade').onchange=start;
window.stopWorkshopTools=stop;window.startWorkshopTools=start;
})();
