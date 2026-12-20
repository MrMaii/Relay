// Animate within the projected plane. Only core.js owns transform on a carrier.
const quiet=matchMedia('(prefers-reduced-motion: reduce)')
const blocked=()=>quiet.matches||document.body.classList.contains('starting')
const $=s=>document.querySelector(s)
const out='cubic-bezier(.17,.76,.15,1)', glide='cubic-bezier(.36,.01,.12,1)'
const pending=new WeakMap()
function move(el,frames,duration,delay=0,easing=out,pseudoElement){
  if(!el||blocked())return
  const key=pseudoElement||'content'
  let group=pending.get(el)
  if(!group)pending.set(el,group={})
  group[key]?.cancel()
  const a=el.animate(frames,{duration,delay,easing,fill:'backwards',pseudoElement})
  group[key]=a
  a.onfinish=a.oncancel=()=>{if(group[key]===a)delete group[key]}
}
quiet.addEventListener('change',()=>{
  if(!quiet.matches)return
  for(const a of document.getAnimations())if(a.effect?.target&&pending.has(a.effect.target))a.cancel()
})
function arrive(el,dx=0,dy=5,delay=0,duration=316){
  move(el,[{opacity:0,translate:dx+'px '+dy+'px'},{opacity:1,translate:'0 0'}],duration,delay)
}
function wipe(el,delay=0,dir=1){
  move(el,[{opacity:.08,clipPath:dir>0?'inset(-4px 99% -4px -4px)':'inset(-4px -4px -4px 99%)',translate:(dir*7)+'px 0'},
    {opacity:1,offset:.51},{opacity:1,clipPath:'inset(-4px)',translate:'0 0'}],372,delay)
}
// Read local offsets before a selection or an in-place rerender. The narrow
// guide travels the whole distance without moving the label or its hit box.
export function marker(selector,vertical=false){
  const old=$(selector)
  if(blocked()||!old)return ()=>{}
  const {offsetLeft:x,offsetTop:y,offsetWidth:w,offsetHeight:h}=old
  const key=old.dataset.id??old.firstElementChild?.dataset.id
  return ()=>{
    const el=$(selector)
    if(!el||el===old||blocked())return
    const dx=x-el.offsetLeft,dy=y-el.offsetTop
    const delta=vertical?dy:dx
    if(!delta&&key===(el.dataset.id??el.firstElementChild?.dataset.id))return
    const size=vertical?el.offsetHeight:el.offsetWidth
    if(!size)return
    const origin=vertical?'0 0':'0 50%'
    const r=(vertical?h:w)/size
    const start=vertical?'translateY('+dy+'px) scaleY('+r+')':'translateX('+dx+'px) scaleX('+r+')'
    move(el,[{transformOrigin:origin,transform:start},{transformOrigin:origin,transform:'none'}],322,0,glide,'::after')
    const logo=el.querySelector('.glyph,.ico,.vendorMark,.marks')
    if(logo)arrive(logo,vertical?-4:0,vertical?0:-3,43,230)
    if(el.matches('.chosen,.project,.selected'))arrive(el.querySelector('.grow,.ch-name'),6,0,28,226)
  }
}
// The account collection is small. Reuse each card's last local position
// across filters without reading the DOM on every animation frame.
export function profiles(){
  if(blocked())return ()=>{}
  const old=new Map([...document.querySelectorAll('.cards .profile')].map(el=>
    [el.dataset.profile,[el.offsetLeft,el.offsetTop]]))
  return ()=>{
    if(!old.size&&!$('.cards'))return
    let i=0
    for(const el of document.querySelectorAll('.cards .profile')){
      const prior=old.get(el.dataset.profile)
      if(!prior)arrive(el,0,10,Math.min(i++*28,140),332)
      else{
        const dx=prior[0]-el.offsetLeft,dy=prior[1]-el.offsetTop
        if(dx||dy)move(el,[{translate:dx+'px '+dy+'px',opacity:.74},{translate:'0 0',opacity:1}],348,0,glide)
      }
    }
    arrive($('#mend strong'),-6,0,30,234)
    arrive($('#list>.empty'),0,5,12,219)
  }
}
export function pickProfile(){
  wipe($('.profile.here .profileName b'),18)
  const card=$('.profile.here')
  move(card,[{transform:'scaleY(0)'},{transform:'scaleY(1)'}],300,0,out,'::after')
  wipe($('#mend strong'),22)
  for(const [i,el] of document.querySelectorAll('#mend button').entries())arrive(el,3,0,i*15,182)
}
export function labelChange(container,direction){
  if(!container||blocked())return
  const groups=['.caption','h1','.current','.spec','.active-actions','.shortcuts']
  groups.forEach((s,i)=>{
    const el=container.querySelector(s)
    if(i===1||i===2)wipe(el,38+i*26,direction)
    else arrive(el,0,direction*7,48+i*24,312)
  })
}
export function syncChange(swap=false){
  const route=$('.route')
  if(!route||blocked())return
  route.classList.add('connecting')
  for(const [i,select] of route.querySelectorAll('select').entries())
    arrive(select,(i?1:-1)*(swap?18:5),0,swap?109:0,281)
  if(swap)move(route.querySelector('.icon-btn .ico'),[{rotate:'-180deg'},{rotate:'0deg'}],437,0,glide)
  arrive($('.syncBody .warnBox'),0,-6,77)
  arrive($('.syncOptions .autoCx'),0,-4,110)
}
export function context(container,reverse=false){
  if(!container||blocked())return
  const d=reverse?-1:1
  const delay=container.querySelector('.arriving')?296:0
  wipe(container.querySelector('.fileHead h2'),36+delay,d)
  arrive(container.querySelector('.fileHead .between'),d*6,0,6+delay,235)
  arrive(container.querySelector('.scanLegend'),0,4,146)
  arrive(container.querySelector('.fileFoot'),0,5,155)
  arrive(container.querySelector('.trail strong'),d*9,0,21)
  arrive(container.querySelector('.docCount'),0,-4,65)
  arrive(container.querySelector('.empty'),0,4)
  for(const [i,row] of container.querySelectorAll('.docRow').entries())arrive(row,d*12,0,45+Math.min(149,i*31))
}
export function fileStep(direction,paged){
  wipe($('.fileHead h2'),54,direction)
  arrive($('.fileHead .between'),direction*5,0,16)
  arrive($('.position strong'),0,direction*7,20,240)
  if(paged)for(const [i,row] of document.querySelectorAll('.docRow').entries())arrive(row,direction*13,0,20+i*28)
}
export function pageDetails(container,base=0,dir=1){
  if(blocked()||!container)return
  const title=container.querySelector('.section-title h1')
  if(title){
    wipe(title,base,dir)
    arrive(title.querySelector('.subname'),9,0,base+124)
  }
  if(container.querySelector('.route')||container.matches('.syncBody'))syncChange()
  for(const [i,el] of container.querySelectorAll('.profile').entries()){
    if(i>24)break
    const d=base+54+Math.min(7,i)*36
    arrive(el,dir*6,10,d,421)
    arrive(el.querySelector('.profileName b'),4,0,d+55,350)
    arrive(el.querySelector('.card-foot'),0,4,d+83,310)
  }
}
export function pageRows(host,delay=0){
  if(!host||blocked())return
  const selectors='.chatrow,.noterow,.logrow,.project,.recent-item'
  let n=0
  for(const el of host.querySelectorAll(selectors)){
    if(n++>26)break
    arrive(el,el.matches('.project')?-9:8,2,delay+Math.min(170,n*24),322)
  }
}

