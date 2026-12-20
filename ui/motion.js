import {pageDetails,pageRows} from './movement.js'
import {duration,gate,cut,fixed,curve} from './sequence.js'
import {endEarlySkip} from './startup.js'
import {closePlate} from './registration.js'
import {meter,resetMeter} from './readout.js'
import {alignWires,branchCurve} from './branches.js'
import {createSpace,bounds} from './core.js'

const $=s=>document.querySelector(s), all=s=>[...document.querySelectorAll(s)]
const clamp=(n,a=0,b=1)=>Math.min(b,Math.max(a,n))
const smooth=t=>t*t*(3-2*t)
const mix=(a,b,t)=>a+(b-a)*t
const reduce=matchMedia('(prefers-reduced-motion:reduce)')
const root=document.body
let space,page='home',account,other,previous,indexed=false
let trayKey='',trayAt=-2000,trayDir=0,trayIndex=0
let memorySlots=[],idleTimer,archiveTime=0,inspect=null,yaw=0
let hold=0,waited=0,braking=false,resumed=null
let intro,skipTimer,change=-2000,switchDir=0,swap=-2000,unfold=-2000
let open=false,from=0,fan=0,drag=null,focus=-1,px=0,py=0,ax=0,ay=0,zoom=1
let foldTimer,routeDir=1
let tap=-1000,tx=0,ty=0
// These phases describe the last presented pose, not the next destination.
const flipMs=470,swapMs=490
let turnStage=1,swapStage=1,routeBow=1
let controlled=-2000
const angles={yaw:{value:0,speed:0},pitch:{value:0,speed:0},zoom:{value:1,speed:0}}
function signalControl(){
  if(controlled<=last)controlled=performance.now()
}
function restStage(){
  ax=ay=0;zoom=1
  signalControl()
}
let pending=false,last=0,hover=[0,0,0],dirty=true,planes=[],stageBounds
const resting={yaw:-8.89,pitch:-8.73,roll:0,x:0,y:0,radius:1}
const destinations={
  '.brand':[-6,23,3,.7], '#nav':[-7,5,2.2,-.42],'.tools':[-9,-18,-2.3,.45],
  '.active':[-13,32,8.6,1.15], '.rail':[-13,-33,-6.5,-.85], '.module-tools':[-22,-6,-2,1.1],
  '.footActions':[-8,19,2.5,1.05],'.auto-status':[-7,-13,-1.3,.25],
  '.section-title':[-4,6,1,-.55],'.filters':[-3,5,1,.24],
  '.cards':[-3,5,1,-.25],'.mend':[-3,5,1,.8],'.memStats':[-3,5,1,.3],
  '.vaultPath':[-3,4,.55,.36],'.scanLegend':[-6,13,2,.35],'.libraryDetail':[-5,-10,-.9,.65],'.shelfNav':[-7,13,2,.48],
  '.projectlist':[-6,19,2.8,.75],'.list':[-3,-7,-.8,-.6],
  '.syncBody':[-5,11,1.8,.35],'.syncOptions':[-6,-14,-1.9,-.65],
  '#main>.panel':[-4,6,1.1,-.45], 'dialog[open]':[-2,4,.65,1.6]
}
let snap=true
const cam={...resting}
function collect(){
  planes=[]
  for(const [sel,pose] of Object.entries(destinations)){
    const el=$(sel)
    if(el){
      const b=bounds(el)
      // Pin the projection to the full search panel. Its lower edge can
      // shorten without shifting the input or resizing the virtual plane.
      if(el.matches('dialog')&&el.querySelector('#quick')){
        const h=parseFloat(getComputedStyle(el).maxHeight)
        if(h>0){b.y+=(h-b.h)*.5;b.h=h}
      }
      // Keep long lists readable even when the list grows past the viewport.
      const far=Math.min(1,innerHeight/b.h)
      planes.push({el,pose:far<1?[pose[0]*far*far,pose[1]*far,pose[2]*far,pose[3]]:pose,b})
    }
  }
  memorySlots=all('.artifactSlot,.shelf').map((el,i)=>{
    const label=el.parentNode.querySelector('.specLabel')
    return {el,b:bounds(el),kit:el.dataset.kit||'file',label,plate:label?bounds(label):null,i}
  })
  const stage=$('#stage')
  stageBounds=stage&&bounds(stage)
  dirty=false
}
function wake(){
  if(pending||!space||document.hidden)return
  pending=true;requestAnimationFrame(draw)
}
function invalidate(){dirty=true;wake()}
function setOpen(yes){
  const stage=$('#stage')
  if(!stage)return
  if(open!==yes){
    clearTimeout(foldTimer)
    stage.classList.toggle('folding',!yes&&!reduce.matches)
    const labels=stage.querySelector('.layer-links')
    labels.inert=!yes
    if(!yes)foldTimer=setTimeout(()=>stage.classList.remove('folding'),165)
    from=fan;unfold=performance.now();open=yes
    restStage();focus=-1
  }
  stage.classList.toggle('expanded',open)
  const b=stage.querySelector('[data-action=expand]')
  b.setAttribute('aria-expanded',String(open))
  const label=open?'合并模块':'分层查看'
  if(b.lastChild.textContent!==label)b.lastChild.textContent=label
  invalidate()
}
function reset(){restStage();setOpen(false);wake()}
function finish(complete=false){
  if(!root.classList.contains('starting'))return
  clearTimeout(skipTimer)
  intro=undefined
  if(!$('#intro').classList.contains('ready'))closePlate()
  const printing=root.classList.contains('printing')
  if(complete!==true)latentPrint=null
  root.classList.remove('starting','printing')
  for(const el of all('header,main,footer'))el.inert=false
  $('#intro .instrument').style.opacity='0'
  $('#grain').style.opacity=''
  if(printing){
    // Finishing normally keeps the ink moving on the live controls. On
    // skip, hand over every hit target immediately without a second fade.
    if(complete!==true||reduce.matches)clearPrint()
  }else if(complete===true&&!reduce.matches)develop()
  else {
    enter($('header'))
    enter($('#main'))
    enter($('#footer'))
  }
  snap=true
  invalidate()
}
// The preflight watchdog measures visible startup only. Edge suspends
// animation frames while occluded, including a window created on a locked
// desktop. Wait until the first visible paint before charging that timeout.
function primeWatch(){
  clearTimeout(skipTimer)
  const waiting=()=>root.classList.contains('starting')&&!document.hidden&&(!space||intro<0)
  if(waiting())skipTimer=setTimeout(()=>{if(waiting())finish()},6000)
}
function replay(){
  if(!space||reduce.matches||page!=='home'||(indexed&&!account)||root.classList.contains('flat'))return finish()
  clearPrint()
  resetMeter(!root.classList.contains('starting'))
  hold=waited=0;braking=false;resumed=null
  reset()
  from=fan=px=py=0;drag=null;hover.fill(0);focus=-1
  change=swap=unfold=-2000;turnStage=swapStage=1
  clearTimeout(skipTimer)
  root.classList.add('starting')
  document.querySelector('.sceneFade')?.remove()
  intro=-1
  primeWatch()
  invalidate()
}
// Print directly on each projected UI surface. The live controls and their
// temporary type screen use two moving edges of the same stepped aperture.
// One small, pixel-aligned type plate is shared by all eight print heads.
// Build it under the primer so text layout, decoding and first rasterization
// do not all land on the same compositor frame as the interface reveal.
function loadTypePage(){
  const paper=document.createElement('canvas')
  const scale=2
  paper.width=129*scale;paper.height=72*scale
  const c=paper.getContext('2d')
  if(!c)return
  c.scale(scale,scale)
  const bars=(ink,rects)=>{
    c.fillStyle=ink
    for(const r of rects)c.fillRect(...r)
  }
  bars('#152033',[[0,1,72,8],[49,25,44,8],[72,54,54,1],[2,51,21,2]])
  bars('#ffda00',[[3,25,39,1],[99,24,15,7],[0,61,56,3]])
  bars('#f6faff',[[4,3,4,4],[10,3,2,4],[28,5,27,1],[60,29,22,2],[72,48,42,2]])
  c.font='bold 9px monospace';c.fillStyle='#182333'
  c.fillText('..+0#0 /',75,9);c.fillText('1/0 - .1 // 00',0,22)
  c.fillText('. 1 : + 11 // 0 .',2,45);c.fillText('... : 101',40,66)
  const image=new Image()
  image.src=paper.toDataURL('image/png')
  document.documentElement.style.setProperty('--type-plate','url('+image.src+')')
  image.decode().catch(()=>{})
}
if(!reduce.matches)loadTypePage()
const arrivalsInk=new Map()
function clearPrint(){
  for(const [node,animations] of arrivalsInk){
    for(const a of animations)a.cancel()
    node.classList.remove('develop')
  }
  arrivalsInk.clear()
}
let latentPrint
function preparePrint(){
  const parts=[]
  const blocks=[
    ['.active',-1,0,356],['.rail',1,14,358],['.module-tools',0,47,315],
    ['#nav',0,31,308],['.brand',-1,56,273],['.tools',1,51,268],
    ['.footActions',-1,73,322],['.auto-status',1,68,321]
  ]
  const timing=[0,.072,.159,.201,.348,.401,.615,.814,1]
  const travel=[0,.184,.364,.382,.55,.573,.799,.928,1.13]
  for(const [idx,[sel,side,delay,duration]] of blocks.entries()){
    const node=$(sel)
    if(!node)continue
    const rows=idx<=1?12:4
    function edge(n,j){
      const lane=j+idx*5
      return Math.max(0,Math.min(1,travel[n]*1.33-.186+
        (.135*Math.sin(lane*13.75)+.057*Math.sin(lane*5.7+Math.floor(n*.5)))*Math.sin(n*.392699)))
    }
    function mask(n,print){
      const a=[],b=[]
      for(let j=0;j<rows;j++){
        const p=edge(n,j)
        // The print is clipped by its parent. Its second edge trails by
        // a narrow band in each lane, clearing the ink behind the head.
        const depth=print?Math.max(0,p-.117-.063*(j%4===1)):p
        const x=side===0?.5-depth*.5:side<0?1-depth:0
        const y=side===0?.5+depth*.5:side<0?1:depth
        const L=x,R=y
        const dot=(v,k)=>(v*114-7).toFixed(2)+'% '+(k/rows*114-7).toFixed(2)+'%'
        a.push(dot(L,j),dot(L,j+1))
        b.unshift(dot(R,j+1),dot(R,j))
      }
      const points=a.concat(b).join(',')
      return print?'polygon(evenodd,-10% -10%,110% -10%,110% 110%,-10% 110%,-10% -10%,'+points+','+a[0]+')':'polygon('+points+')'
    }
    const frames=timing.map((offset,n)=>({
      offset,clipPath:mask(n,false),
      translate:((side||0)*[-13,-7,2,-1,0,0,0,0,0][n])+'px 0'
    }))
    const options={duration,delay,fill:'backwards',easing:'linear'}
    const entry=new KeyframeEffect(node,frames,options)
    const ink=timing.map((offset,n)=>({
      offset,clipPath:mask(n,true),opacity:[0,.95,.94,.87,.91,.76,.53,.12,0][n],
      // A short lateral kick in the printing layer. Keep its pixels cached.
      translate:([0,1,-5,-5,4,4,1,0,0][n]*(side||1))+'px 0'
    }))
    parts.push({node,entry,ink,options})
  }
  return parts
}
function develop(){
  clearPrint()
  const parts=latentPrint?.every(p=>p.node.isConnected)?latentPrint:preparePrint()
  latentPrint=null
  for(const part of parts){
    const {node}=part
    node.classList.add('develop')
    const entry=new Animation(part.entry,document.timeline)
    // Edge binds a pseudo-element only once its host class is active.
    // Attach after .develop so the type ink is present in a real window.
    const grain=node.animate(part.ink,{...part.options,pseudoElement:'::after'})
    entry.play()
    arrivalsInk.set(node,[entry,grain])
    entry.onfinish=()=>{
      if(arrivalsInk.get(node)?.[0]===entry){
        node.classList.remove('develop')
        arrivalsInk.delete(node)
      }
    }
  }
}

function primeAccount(a){
  // Use the real account's silhouette while the index is arriving. Do
  // not mark the data ready or release the alignment gate here.
  if(indexed||!root.classList.contains('starting'))return
  account=a;invalidate()
}
function view(name,a,b,dir){
  const now=performance.now()
  indexed=true
  // A finished, empty index must never wait at the account shot.
  if((name!=='home'||!a)&&root.classList.contains('starting'))finish()
  if(name!==page||dir||reduce.matches)clearPrint()
  if(name!==page){
    const order=['home','accounts','sessions','memory','sync']
    routeDir=Math.sign(order.indexOf(name)-order.indexOf(page))||1
    if(name!=='memory'){trayKey='';inspect=null;yaw=0}
    if(!reduce.matches&&!root.matches('.priming,.flat')&&[page,name].some(v=>v==='home'||v==='sync'||v==='memory'))space?.fadeScene()
    snap=true;open=false;from=fan=0;drag=null;focus=-1
    restStage();swap=change=-2000;turnStage=swapStage=1;routeBow=1;previous=null
  }else if(dir&&name==='home'){
    // Before the narrowest edge we can change the incoming face. After
    // that point mirror the phase, so a new turn starts in the same pose.
    const shown=turnStage<.5&&previous?previous:account
    const progress=Math.min(turnStage,1-turnStage)
    if(turnStage>=1)switchDir=dir
    turnStage=a?.id===shown?.id?1-progress:progress
    change=now-turnStage*flipMs
    previous=shown
    restStage()
  }else if(name==='sync'&&a&&b&&a.id===other?.id&&b.id===account?.id){
    routeBow=swapStage<1?-routeBow:1
    swapStage=1-swapStage
    swap=now-swapStage*swapMs
  }else if(name==='sync'&&(a?.id!==account?.id||b?.id!==other?.id)){
    swapStage=1;swap=-2000;routeBow=1
  }
  page=name;account=a;other=b
  if(name==='home')setOpen(open)
  if(space&&root.classList.contains('starting')&&intro===undefined)replay()
  invalidate()
}
function alignDirectories(port){
  const lines=$('.dirLinks')
  if(!lines||innerWidth<800||!port)return
  const b=lines.getBoundingClientRect(),sx=port.x-b.left,sy=port.y-b.top
  const rows=all('.dirRow')
  const dot=lines.querySelector('circle')
  dot.setAttribute('cx',sx);dot.setAttribute('cy',sy)
  lines.querySelectorAll('g').forEach((g,i)=>{
    const e=rows[i].querySelector('.dirPort').getBoundingClientRect()
    const x=e.left+e.width/2-b.left,y=e.top+e.height/2-b.top
    const d=branchCurve(sx,sy,x,y)
    g.classList.toggle('lit',rows[i].matches(':hover,:focus-visible'))
    if(g.firstChild.getAttribute('d')!==d)for(const path of g.children)path.setAttribute('d',d)
  })
}
function draw(now){
  pending=false
  const quiet=reduce.matches
  // An expensive frame or a hidden tab should pause the action rather
  // than jumping over the laser strike or the lock on the following frame.
  if(intro>=0){
    const period=now-Math.max(intro,last)
    if(period>48)intro+=period-32
  }
  const dt=clamp(now-last,1,64)
  last=now
  const ease=(ts,n)=>quiet?1:clamp((now-ts)/n)
  const clock=intro>=0?Math.max(0,now-intro)/1000:0
  // Ease the plotter into a measuring hold instead of snapping it to
  // a fixed timestamp. The area under the velocity ramp is exactly ramp.
  // If the index arrives part-way through braking, resume at that speed.
  const ramp=.184
  if(!indexed&&clock>gate-ramp)braking=true
  if(braking&&!resumed){
    const u=clamp((clock-gate+ramp)/(2*ramp))
    waited=u<1?ramp*u*u:clock-gate
    hold=waited
    if(indexed)resumed={at:clock,brake:u}
  }
  let time=clock-waited
  if(resumed){
    const span=.146*resumed.brake
    const phase=span?clamp((clock-resumed.at)/span):1
    time-=span*resumed.brake*phase*(1-.5*phase)
  }
  if(intro>=0&&(quiet||time>=duration))finish(!quiet)
  const launch=intro!==undefined,q=launch?fixed(time):null
  const turning=turnStage=ease(change,flipMs),reverse=swapStage=ease(swap,swapMs),lift=ease(unfold,510)
  const shift=Math.sin(turning*Math.PI)
  fan=mix(from,+open,smooth(lift))
  const compact=innerWidth<800
  const k=compact?.25:1
  const wanted={
    yaw:resting.yaw+k*px*.65,
    pitch:resting.pitch+k*py*.42,
    roll:0,
    radius:1,
    x:k*px*.094,y:k*py*.055
  }
  let moving=launch||lift<1||turning<1||reverse<1
  function advance(a,b,threshold=.004){
    const n=mix(a,b,quiet||launch||snap?1:1-Math.exp(-dt/67))
    if(Math.abs(b-n)<threshold)return b
    moving=true
    return n
  }
  for(const key in cam)cam[key]=advance(cam[key],wanted[key],key==='radius'?.00004:.002)

  const response=clamp(now-controlled,0,dt)
  // An exact critically damped step. Keep drag one-to-one and carry
  // velocity through repeated wheel ticks without a spring overshoot.
  function settle(channel,target,ms,epsilon,direct=false){
    const error=channel.value-target
    if(!(direct||quiet||launch||snap)&&Math.abs(error)>epsilon){
      const t=response/ms,decay=Math.exp(-t)
      const correction=channel.speed+error/ms
      const distance=(error+correction*response)*decay
      if(error*distance>0&&Math.abs(distance)>epsilon){
        moving=true
        channel.speed=(channel.speed-t*correction)*decay
        return channel.value=target+distance
      }
    }
    channel.speed=0
    return channel.value=target
  }
  const azimuth=settle(angles.yaw,ax,39,.018,drag)
  const elevation=settle(angles.pitch,ay,39,.018,drag)
  const magnification=settle(angles.zoom,zoom,32,.00018)
  snap=false
  space.look(cam)
  const measured=dirty
  if(dirty)collect()
  if(launch)$('#grain').style.opacity=curve(3.74,4.69,q.seconds)
  // Prepare the actual perspective, glyphs and filtered surfaces behind
  // the cover. This avoids compiling the UI in the first interactive frame.
  const handover=launch&&indexed&&time>=cut
  // A delayed index may arrive well after shader preflight. Give the real
  // controls their inert surfaces as soon as they exist, not on the cut.
  const layout=launch&&indexed&&!$('#main').inert
  if(layout)for(const el of all('header,main,footer'))el.inert=true
  if(!launch||layout||measured||intro<0&&indexed){
    for(const {el,b,pose} of planes)space.surface(el,b,pose)
  }
  if(launch&&indexed&&!handover&&!latentPrint&&$('.deck'))latentPrint=preparePrint()
  if(handover&&!root.classList.contains('printing')){
    develop()
    root.classList.add('printing')
  }
  const stage=$('#stage')
  // A nominal transform would put the badge on the wrong axis for a few
  // frames. The account shell arrives before the index. Wait for its real
  // stage and let the inbound lines keep travelling in the meantime.
  if(launch&&!stage&&!indexed)return
  const p={box:{x:0,y:0},unit:0,duo:null,slide:0,spread:1,turn:-22,tilt:-10,bank:-8,fan:0,bump:0,hover}
  if(launch){
    p.plate=q;p.preflight=intro<0;p.hold=hold
    p.unit=innerHeight/7;p.box={x:innerWidth*.5,y:innerHeight*.44}
  }
  if(page==='home'&&stage){
    const b=launch&&stageBounds||bounds(stage),size=Math.min(b.w/4.66,b.h/6.95)
    const pitchUp=mix(-11,-55,fan)
    p.box={x:b.x-innerWidth*(compact?0:.031),y:b.y-b.h*.025}
    p.unit=mix(size,Math.min(b.w/6.4,b.h/10.35),fan)*magnification*(1-.12*shift)
    p.turn=mix(mix(-26,-8,fan)+azimuth-px*1.35,-91,shift*shift)
    p.tilt=pitchUp+elevation+py*.94
    p.bank=mix(-11,-4,fan)+5*shift*switchDir
    p.slide=.15+shift*.27
    p.fan=fan;p.bump=shift*.4
    for(let i=0;i<3;i++)hover[i]=advance(hover[i],+(focus===i&&open))
  }else if(page==='sync'){
    const spots=all('.terminal,.cl-stage').map(el=>{
      const b=el.getBoundingClientRect()
      return {x:b.left+b.width/2,y:b.top+b.height/2,w:b.width,h:b.height}
    })
    if(spots.length){
      const [a,b]=spots, s=smooth(reverse),wave=Math.sin(reverse*Math.PI)
      p.unit=Math.min(a.w/3.6,a.h/4.9)*(1-.27*wave)
      p.box=b?{x:mix(b.x,a.x,s),y:mix(b.y,a.y,s)-36*wave*routeBow}:a
      if(b&&other)p.duo={x:mix(a.x,b.x,s),y:mix(a.y,b.y,s)+36*wave*routeBow}
      // The right mesh becomes the left one on each swap. Its angle,
      // depth and lift must all follow that same physical object.
      p.turn=mix(25,-25,s)+wave*11*routeBow
      p.slide=wave*1.3*routeBow
      p.bank=mix(5,-5,s)-wave*9*routeBow
      p.spread=0
    }
  }
  if(page==='sessions')alignWires()
  if(page==='memory'){
    const gallery=!!$('.gallery'),tray=$('.shelf')
    const progress=ease(trayAt,tray?780:910)
    const parked=!!$('#dialog[open]')||document.hidden||root.classList.contains('flat')
    if(!quiet&&!parked)archiveTime+=dt
    if(progress<1&&!parked)moving=true
    const selectedKit=gallery?$('.specimen:focus-visible'):null
    const slots=memorySlots.map(slot=>{
      const {el,b,kit,label,plate,i}=slot
      const over=selectedKit?selectedKit.contains(el):!!el.closest('button:hover,.exhibit.turning')||!!el.querySelector('.archiveFace:hover')
      if(label)space.surface(label,plate,[-6,(2-i)*6,1-i*.5,.53])
      slot.heat=advance(slot.heat||0,+over,.012)
      return {b,kit,over:slot.heat,i}
    })
    yaw=advance(yaw,inspect?.yaw||0,.001)
    p.memory={slots,yaw,gallery,progress,key:trayKey,dir:trayDir,data:tray?.dataset,time:quiet?0:archiveTime*.001,quiet,px:quiet?0:px,py:quiet?0:py}
    // The gallery rests at a lower frame rate. Pointer moves wake it immediately.
    if(!quiet&&!parked&&!moving&&slots.length){
      clearTimeout(idleTimer)
      idleTimer=setTimeout(wake,42)
    }
  }
  let positions
  try{
    if(launch)p.dial=meter(q,dt,account)
    positions=root.classList.contains('flat')?[]:space.draw(p,turning<.5&&previous?previous:account,other)
    if(positions===null)return // preflight will wake the renderer
    if(root.classList.contains('priming')&&(positions.length||root.classList.contains('flat'))){
      root.classList.remove('priming')
      if(!launch&&!quiet&&!root.classList.contains('flat')){
        screen.animate([{opacity:0},{opacity:1}],{duration:220,easing:'ease-out'})
        $('.fallback')?.animate([{display:'grid',opacity:1},{display:'grid',opacity:0}],
          {duration:190,easing:'ease-in'})
      }
    }
    if(launch&&q.t===0)$('#intro').classList.add('ready')
    if(p.memory)alignDirectories(p.memory.port)

  }catch(error){
    if(!launch){
      console.warn('Relay · vector view',error)
      vectorMode()
      return
    }
    console.warn('Relay · opening',error)
    finish()
    return
  }
  // Give the first WebGL submission a paint opportunity before starting
  // the timeline so shader setup never consumes the first drawing beat.
  if(intro===-1)intro=-2
  else if(intro===-2){
    clearTimeout(skipTimer)
    intro=performance.now()
  }
  if(stage&&(open||stage.classList.contains('folding'))&&positions.length){
    const r=stage.getBoundingClientRect()
    all('.pin').forEach((el,i)=>{
      const side=i===1?-1:1
      const x=positions[i].x-r.left+side*p.unit*(i===1?2.22:1.86)
      el.style.left=clamp(x-el.offsetWidth/2,3,r.width-el.offsetWidth-3)+'px'
      el.style.top=clamp(positions[i].y-r.top-el.offsetHeight/2,0,r.height-el.offsetHeight-49)+'px'
      space.surface(el,bounds(el),[-13,-24*side,-6*side,.6])
    })
  }
  if(moving)wake()
}
const introEl=$('#intro')
endEarlySkip()
introEl.addEventListener('click',()=>finish())
document.addEventListener('keydown',e=>{
  if(!root.classList.contains('starting'))return
  if(['Escape','Enter',' '].includes(e.key)){
    finish();e.stopImmediatePropagation();e.preventDefault()
  }else if(!e.altKey&&!e.metaKey&&(e.ctrlKey&&e.key.toLowerCase()==='k'||/^[1-9]$/.test(e.key)||e.key.startsWith('Arrow'))){
    finish()
  }
},true)
document.addEventListener('pointerdown',e=>{
  if(e.button===0&&page==='memory'&&e.target.closest('.exhibit')&&!root.classList.contains('flat')){
    const surface=e.target.closest('.exhibit')
    inspect={x:e.clientX,yaw,start:yaw,id:e.pointerId}
    surface.setPointerCapture(e.pointerId)
    surface.classList.add('turning')
    return
  }
  if(e.target.id!=='handle'||e.button!==0)return
  if(drag)return
  ax=angles.yaw.value;ay=angles.pitch.value
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,ax,ay,dist:0}
  e.target.setPointerCapture(e.pointerId)
})
document.addEventListener('pointermove',e=>{
  if(root.classList.contains("starting"))return
  if(inspect&&inspect.id===e.pointerId){
    inspect.yaw=clamp(inspect.start+(e.clientX-inspect.x)*.012,-2.72,2.72)
  }else if(drag){
    if(drag.id!==e.pointerId)return
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y
    drag.dist=Math.max(drag.dist,Math.hypot(dx,dy))
    const limit=open?18:48
    ax=clamp(drag.ax+dx*.26,-limit,limit*1.8)
    ay=clamp(drag.ay+dy*.19,-limit*.68,limit)
  }else if(!reduce.matches&&!$('#dialog').open){
    px=e.clientX/innerWidth-.5;py=e.clientY/innerHeight-.5
    focus=e.target.id==='handle'&&open?(space?.hit(e.clientX,e.clientY)??-1):-1
  }
  wake()
})
function releaseModel(e){
  if(inspect?.id!==e.pointerId)return
  $('.exhibit')?.classList.remove('turning')
  inspect=null;wake()
}
for(const event of ['pointercancel','pointerup','lostpointercapture'])document.addEventListener(event,releaseModel,true)
document.addEventListener('pointerup',e=>{
  if(!drag||drag.id!==e.pointerId)return
  const click=drag.dist<5
  drag=null
  if(click){
    const now=performance.now()
    if(now-tap<305&&Math.hypot(e.clientX-tx,e.clientY-ty)<9){tap=-1000;return reset()}
    tap=now;tx=e.clientX;ty=e.clientY
    const i=space?.hit(e.clientX,e.clientY)??-1
    if(!open&&(i>=0||root.matches('.priming,.flat')))setOpen(true)
    else if(i>=0)all('.pin')[i]?.click()
  }
})
for(const name of ['pointercancel','lostpointercapture'])document.addEventListener(name,e=>{
  if(drag?.id===e.pointerId)drag=null
})
document.addEventListener('dblclick',e=>{if(e.target.id==='handle')reset()})
document.addEventListener('wheel',e=>{
  if(e.target.id==='handle'&&!e.ctrlKey&&innerWidth>=800){
    e.preventDefault();signalControl();zoom=clamp(zoom-Math.sign(e.deltaY)*.052,.73,1.2);wake()
  }
},{passive:false})
window.addEventListener('resize',()=>{space?.resize();invalidate()})
document.addEventListener('scroll',invalidate,true)
document.addEventListener('visibilitychange',()=>{
  primeWatch()
  invalidate()
})
reduce.addEventListener('change',()=>{if(reduce.matches){finish();clearPrint()}invalidate()})
const uiChanges=new MutationObserver(invalidate)
for(const el of all('header,main,footer,dialog'))uiChanges.observe(el,{childList:true,subtree:true,attributes:true,attributeFilter:['open']})
document.fonts.ready.then(invalidate)
const screen=$('#scene')
function vectorMode(){
  root.classList.add('flat')
  root.classList.remove('priming')
  focus=-1;drag=inspect=null
  $('.exhibit')?.classList.remove('turning')
  $('.sceneFade')?.remove()
  finish();clearPrint();invalidate()
}
screen.addEventListener('webglcontextlost',e=>{
  e.preventDefault()
  vectorMode()
})
createSpace(screen,invalidate).then(w=>{
  space=w
  if(root.classList.contains('starting'))replay()
  invalidate()
}).catch(e=>{console.error(e);vectorMode()})
// Keep all account actions accessible even if the renderer fails to initialize.
primeWatch()

// Keep the camera fixed on navigation. Animate control contents independently
// of their matrix3d carrier, so the resting hit plane never swings into place.
const parts='h1,h2,h3,p,pre,label,button,select,input,summary,.caption,.badge,.current strong,.rail-head>b,.rail-head>span,.autoPair>span,.autoTitle,.logrow,.field,.notice,.info,.groupEntry,.participants,.listhead,.ch-name,.desc,.bubble,.dialogText,.autoCx>b,.mend>strong,.memStats>small,.logo,.dlgbody small,.dlgbody b,.dlgbody strong,.dlgfoot>span,.empty,.route label,.syncBody>.between>b'
const arrivals=new WeakMap()
function enter(container,delay=0){
  if(!container||reduce.matches||root.classList.contains('starting'))return
  arrivals.set(container,performance.now()+delay)
  pageDetails(container,delay,routeDir)
  pageRows(container,delay+48)
  const nodes=[...container.querySelectorAll(parts)]
  const sequence=nodes.filter(el=>!el.parentElement.closest(parts)&&!el.closest('.layer-links,.branchNode,.archiveFace,.specimen,.dirRow,.profile,.list .chatrow,.project,.logrow,.docRow,.fileHead,.trail,.section-title h1,.route,.warnBox,.autoCx,.scanLegend,.fileFoot'))
  const speed=sequence.length>18?14:24
  for(const [i,el] of sequence.slice(0,100).entries()){
    const panel=el.closest('.rail,.tools,.auto-status')
    const wait=delay+Math.min(i*speed,196)
    const x=panel?12:el.closest('.active')?-12:el.closest('.section-title,#nav')?0:routeDir*5
    const rise=panel?0:4
    el.animate([{opacity:0,translate:x+'px '+rise+'px'},{opacity:1,translate:'0 0'}],
      {duration:339,delay:wait,fill:'backwards',easing:'cubic-bezier(.16,.72,.23,1)'})
  }
}
// During the very short overlap keep the departing DOM inert, with its original
// projection. Shadow DOM keeps its IDs and actions out of application queries.

let sheet,lastExit
function exitSheet(){
  if(sheet)return sheet
  // Restore every local skin and the same page selectors inside the shadow
  // tree. In particular, body[data-page] controls the projected list offsets.
  const css=[]
  for(const source of document.styleSheets){
    for(const rule of source.cssRules){
      if(rule.type===CSSRule.FONT_FACE_RULE||rule.type===CSSRule.KEYFRAMES_RULE)continue
      css.push(rule.cssText)
    }
  }
  css.push('*{animation:none!important;transition:none!important} .exitFrame{display:contents!important}')
  sheet=new CSSStyleSheet()
  sheet.replaceSync(css.join('\n'))
  return sheet
}
function leave(container){
  if(!container||!container.children.length||reduce.matches||root.classList.contains('starting'))return
  lastExit?.remove()
  // A quick reversal should never flash controls whose entrance hasn't begun.
  const elapsed=performance.now()-(arrivals.get(container)??-1000)
  if(elapsed<=0)return
  const host=document.createElement('div')
  host.inert=true
  host.setAttribute('aria-hidden','true')
  host.className='leaving'
  const portal=host.attachShadow({mode:'closed'})
  portal.adoptedStyleSheets=[exitSheet()]
  const copy=container.cloneNode(true)
  const box=bounds(container)
  Object.assign(copy.style,{position:'fixed',left:(box.x-box.w/2)+'px',top:(box.y-box.h/2)+'px',
    width:box.w+'px',height:box.h+'px',margin:'0',pointerEvents:'none'})
  // Shallow wrappers keep ancestor selectors on partial exits (.list, .active,
  // .syncBody). Only the original element determines the position.
  let frame=copy
  for(let p=container.parentElement;p;p=p.parentElement){
    const context=p.cloneNode(false)
    context.classList.add('exitFrame')
    context.append(frame)
    frame=context
    if(p===root)break
  }
  if(copy.querySelector('.vendorMark'))frame.prepend($('.definitions').cloneNode(true))
  const scroll=[]
  for(const el of container.querySelectorAll('.projectlist,.list,.channels,.treeScroll,.documents')){
    if(el.scrollTop||el.scrollLeft)scroll.push([el.classList[0],el.scrollLeft,el.scrollTop])
  }
  const top=container.scrollTop,left=container.scrollLeft
  portal.append(frame)
  root.append(host);lastExit=host
  if(top||left)copy.scrollTo(left,top)
  for(const [cls,x,y] of scroll)copy.querySelector('.'+cls)?.scrollTo(x,y)
  // Fade the whole projected surface once. A few short, staggered translations
  // retain the release of the separate controls without compositing every glyph.
  const clusters='.active,.rail,.module-tools,.section-title,.filters,.cards,.projectlist,.list,.vaultPath,.syncBody,.syncOptions'
  for(const [i,el] of copy.querySelectorAll(clusters).entries()){
    el.animate([{translate:'0 0'},{translate:'0 -5px'}],
      {duration:139,delay:Math.min(20,i*6),fill:'forwards',easing:'cubic-bezier(.38,0,.78,.64)'})
  }
  const fade=host.animate([{opacity:Math.min(1,elapsed/170)},{opacity:0}],
    {duration:155,fill:'forwards',easing:'cubic-bezier(.43,0,.63,.93)'})
  const drop=()=>{host.remove();if(lastExit===host)lastExit=null}
  fade.finished.then(drop,drop)
  setTimeout(drop,255)
}
function archive(key){
  const tray=$('.shelf')?.dataset
  const id=key||'file:'+tray.id
  if(trayKey!==id){
    inspect=null;yaw=0
    trayDir=tray&&trayKey.startsWith('file:')?(+tray.index<trayIndex?-1:1):0
    trayKey=id;trayAt=performance.now()
  }
  trayIndex=Number(tray?.index||0)
  invalidate()
}
export default {primeAccount,archive,view,replay,finish,reset,enter,leave,expand:()=>setOpen(!open)}
