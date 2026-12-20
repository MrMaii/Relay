import {crystal,spectral} from './prism.js'
import {contour,opticalPass} from './refraction.js'
import {vault} from './vault.js'
import {tear} from './tear.js'
import {assembly} from './assembly.js'
import {setExposure,developPlate,closePlate,lightTracks} from './registration.js'
import * as T from './engine.js'
const rad=Math.PI/180
const group=(parent,x=0,y=0,z=0)=>{
  const g=new T.Group();g.position.set(x,y,z);parent.add(g);return g
}
const paint=(color)=>crystal(color,.1,.24)
const ink=color=>new T.MeshBasicMaterial({color})
const put=(g,geo,m,x,y,z)=>{
  const mesh=new T.Mesh(geo,m)
  mesh.position.set(x,y,z);g.add(mesh)
  return mesh
}
const steel=crystal(0xe1edff,.19,.66,.27),rim=crystal(0xb3d6ff,.23,.54,.267)
const carbon=crystal(0xefeefa,.21,.5,.191),black=crystal(0xb7d0ed,.23,.53,.22)
const porcelain=crystal(0xe4f2ff,.24,.6,.225),yellow=ink(0xffdc00)
const white=crystal(0x0b2229,.26,.145,.91)
const crest={claude:crystal(0x0b2229,.26,.145,.91,'claude'),codex:crystal(0x0b2229,.26,.145,.91,'codex')}
const bevel=(g,m,w,h,d,x,y,z,r=.008)=>put(g,new T.RoundedBoxGeometry(w,h,d,2,r),m,x,y,z)
function panel(g,m,w,h,thick,cut,z,bevel=.012){
  const shape=new T.Shape(),a=w/2,b=h/2
  const pts=[[-a,-b+cut],[-a,b-.06],[-a+.06,b],[a-cut,b],[a,b-cut],[a,-b+.06],[a-.06,-b],[-a+cut,-b]]
  pts.forEach(([x,y],k)=>k?shape.lineTo(x,y):shape.moveTo(x,y))
  shape.closePath()
  return put(g,new T.ExtrudeGeometry(shape,{depth:thick,bevelThickness:bevel,bevelSize:bevel,bevelSegments:3}),m,0,0,z)
}
function texture(w,h,draw,readback=false){
  const c=document.createElement('canvas');c.width=w;c.height=h
  draw(c.getContext('2d',{willReadFrequently:readback}),w,h)
  const tex=new T.CanvasTexture(c)
  tex.colorSpace=T.SRGBColorSpace;tex.anisotropy=4
  return tex
}
function graphic(g,w,h,x,y,z,map,lit=false){
  const options={map,transparent:true,depthWrite:false,side:T.DoubleSide}
  const m=lit?new T.MeshStandardMaterial({...options,roughness:.4,metalness:0}):new T.MeshBasicMaterial(options)
  return put(g,new T.PlaneGeometry(w,h),m,x,y,z)
}

function lights(scene){
  scene.add(new T.AmbientLight(0xf7fcff,1.82))
  for(const [x,y,z,c,p] of [[-6,8,6,0xfff7eb,1.62],[4,5,-6,0xe3f7ff,2.45],[3,-3,8,0xd3deff,.42]]){
    const l=new T.DirectionalLight(c,p);l.position.set(x,y,z);scene.add(l)
  }
}
// Extrude the two local vector marks. SVG subpaths inside the outline form holes.
async function emblem(file,steps){
  const svg=await (await fetch(file)).text()
  const d=new DOMParser().parseFromString(svg,'image/svg+xml').querySelector('path').getAttribute('d')
  const path=document.createElementNS('http://www.w3.org/2000/svg','path')
  const chunks=d.match(/[Mm][^Mm]*/g)
  const shape=new T.Shape(),contours=[]
  let x=0,y=0
  for(const [i,chunk] of chunks.entries()){
    const sub=i?new T.Path():shape
    const ring=[];contours.push(ring)
    path.setAttribute('d',i?'M'+x+' '+y+chunk:chunk)
    const len=path.getTotalLength(),n=i?74:steps
    const first=path.getPointAtLength(i?.001:0)
    for(let j=0;j<n;j++){
      const p=path.getPointAtLength(j===0&&i?.001:j*len/n)
      const args=[(p.x-12)*.067,(12-p.y)*.067]
      ring.push(args)
      j?sub.lineTo(...args):sub.moveTo(...args)
    }
    sub.closePath();x=first.x;y=first.y
    if(i)shape.holes.push(sub)
  }
  const geo=new T.ExtrudeGeometry(shape,{depth:.058,bevelEnabled:true,bevelSize:.007,bevelThickness:.008,bevelSegments:3})
  contour(file.startsWith('claude')?'claude':'codex',contours)
  geo.userData.contours=contours
  return geo
}
// A removable layer of smoked print, optically separated from the cover.
// Clear apertures expose the chassis, bevel and rear index through the glass.
function transfer(c,w,h){
  c.beginPath()
  const path=[[0,34],[34,0],[w-109,0],[w,109],[w,h-34],[w-34,h],[109,h],[0,h-109]]
  for(const [x,y] of path)c.lineTo(x,y)
  c.closePath();c.clip()
  const ink=c.createLinearGradient(0,0,w*.73,h)
  for(const [p,col] of [[0,'#363946'],[.19,'#222736'],[.52,'#343b49'],[.84,'#1e2531'],[1,'#30333d']])ink.addColorStop(p,col)
  c.fillStyle=ink;c.fillRect(0,0,w,h)
  // Only the header and the serial rail are opaque. The central
  // window transmits the actual rear plates and studio backdrop.
  c.save()
  c.globalCompositeOperation='destination-out'
  c.fillStyle='#111'
  c.beginPath()
  c.moveTo(0,214);c.lineTo(w-125,214);c.lineTo(w,342)
  c.lineTo(w,h-403);c.lineTo(128,h-403);c.lineTo(0,h-532)
  c.closePath();c.fill()
  c.restore()
  c.fillStyle='#121826ad'
  for(let k=0;k<19;k++)c.fillRect(w-29-(k%6===0?11:0),819+27*k,k%6===0?31:16,6)
  c.strokeStyle='#c3c8d07a';c.lineWidth=1.6
  c.beginPath();c.moveTo(w-176,19);c.lineTo(w-119,19);c.lineTo(w-19,119);c.lineTo(w-19,165);c.stroke()
}
const marks={}
function badge(parent,solid=true){
  const holder=group(parent),cards=[],labels=[]
  const parts={pins:[],rails:[],cover:[],legends:[]}
  const film=crystal(0xc7d9eb,.2,.52,.34)
  const obsidian=crystal(0xeaf9fd,.213,.57,.59,'panel')
  const signal=ink(0x40f5b0),underprint=ink(0xfdfdff)
  const printFoil=texture(768,768,(c,w,h)=>{
    const ramp=c.createLinearGradient(15,52,w,h*.46)
    for(const [o,v] of [[0,'#0b111f'],[.22,'#222935'],[.66,'#121724'],[1,'#071126']])ramp.addColorStop(o,v)
    c.fillStyle=ramp;c.fillRect(0,0,w,h)
    c.translate(w*.5,h*.5)
    c.save();c.rotate(.54)
    for(const [x,d,a] of [[-367,30,.59],[-297,76,.04],[-203,3,.119],[84,104,.13],[193,2,.46],[222,98,.072]]){
      c.fillStyle='rgb(229 238 251 / '+a+')';c.fillRect(x,-600,d,1200)
    }
    c.restore()
  })
  printFoil.offset.set(.5,.5);printFoil.repeat.set(.55,.55)
  underprint.map=printFoil
  for(let i=0;i<(solid?3:1);i++){
    const g=group(holder)
    cards.push(g)
    panel(g,i===0?steel:i===1?rim:porcelain,2.61,3.94,.035,.235,-.052,.011)
    panel(g,i===0?black:i===1?carbon:rim,2.64,3.98,.009,.24,.001,.005)
    const cover=panel(g,i===0?obsidian:i===1?porcelain:film,2.565,3.895,.041,.22,.033,.012)
    const base=panel(g,carbon,2.58,3.91,.01,.22,-.084,.008)
    if(i){
      // A raised edge, printed index and the actual number of items in this layer.
      bevel(g,i===1?rim:carbon,.049,3.287,.014,-1.23,.04,.104)
      bevel(g,rim,.025,2.87,.047,1.295,-.07,.051)
      const paper=texture(640,944,()=>{})
      labels.push(paper)
      parts.legends.push(graphic(g,2.1,3.14,.04,0,.128,paper))
      for(let j=0;j<3;j++)bevel(g,i===1?steel:rim,.058,.184,.027,.785+j*.105,-1.57,.11,.005).rotation.z=-.48
      continue
    }
    parts.base=base;parts.cover.push(cover)
    // Opaque ink is visible in the refraction pass, including on disassembly.
    const print=graphic(g,2.407,3.735,0,0,.019,texture(1200,1862,transfer))
    print.material.side=T.FrontSide
    print.material.alphaTest=.47
    print.material.depthWrite=true
    print.material.transparent=false
    parts.print=print
    // Slotted top edge and the recessed contacts along the bottom of the pass.
    parts.cover.push(bevel(g,black,.68,.087,.013,0,1.74,.091,.006))
    parts.cover.push(bevel(g,rim,.58,.028,.018,0,1.735,.105))
    parts.cover.push(bevel(g,signal,.155,.042,.02,-1.02,1.722,.102))
    parts.rails.push(bevel(g,steel,.05,2.94,.108,1.313,.134,-.006,.017))
    parts.rails.push(bevel(g,yellow,.053,2.13,.074,-1.32,-.22,.004,.01))
    for(let k=0;k<12;k++)parts.pins.push(bevel(g,steel,.043,.103,.019,-.424+k*.078,-1.977,.014,.004))
    for(let k=0;k<3;k++)parts.cover.push(bevel(g,yellow,.052,.173,.021,.78+k*.105,1.548,.094,.005))
    for(const tip of parts.cover.slice(-3))tip.rotation.z=-.48
    const glint=texture(512,800,(c,w,h)=>{
      const gr=c.createLinearGradient(0,0,w,h)
      for(const [p,v] of [[0,.046],[.26,.007],[.56,.004],[.78,.029],[1,.002]])gr.addColorStop(p,'rgba(216,227,248,'+v+')')
      c.fillStyle=gr;c.fillRect(0,0,w,h)
      c.strokeStyle='#f6fbff03';c.lineWidth=1
      for(let x=-560;x<w;x+=14){c.beginPath();c.moveTo(x,0);c.lineTo(x+h*.68,h);c.stroke()}
    })
    parts.cover.push(graphic(g,2.42,2.45,0,.09,.1,glint))
    parts.rails.push(bevel(g,steel,.026,2.71,.045,1.337,.12,.01,.008))
    parts.cover.push(bevel(g,rim,2.15,.014,.01,0,-1.11,.105,.002))
  }
  const front=cards[0]
  const glyph=group(front,0,.17,.12)
  const tag=texture(1024,224,()=>{})
  parts.glyph=glyph
  parts.label=graphic(front,2.24,.49,0,-1.50,.117,tag)
  // Labels are exterior ink. Camera distance alone would sometimes
  // draw them before the cover when the user tips the badge up.
  for(const layer of [parts.label,...parts.legends]){
    layer.renderOrder=4
    layer.userData.lensSurface=true
    layer.material.side=T.FrontSide
  }
  for(const obj of parts.cover)obj.userData.lensSurface=true
  let last=''
  function set(a){
    if(!a)return
    const key=[a.kind,a.number,a.count,a.running,a.notes,a.group].join('/')
    if(last===key)return
    last=key
    labels.forEach((label,index)=>{
      const ctx=label.image.getContext('2d')
      ctx.clearRect(0,0,640,944)
      ctx.fillStyle='#262a31'
      ctx.font='bold 92px Arial'
      ctx.fillText(index?'MEMORY':'SESSIONS',12,94,616)
      ctx.fillRect(16,152,608,6)
      ctx.font='bold 284px Arial'
      ctx.fillText(String((index?a.notes:a.count)??0).padStart(2,'0'),0,495,630)
      ctx.font='42px monospace'
      ctx.fillText(index?'FILES':'THREADS',17,570)
      ctx.fillStyle='#515963'
      ctx.fillRect(16,745,606,2)
      ctx.font='bold 47px Arial'
      ctx.fillText(a.kind.toUpperCase()+' / '+a.number,18,854)
      label.needsUpdate=true
    })
    glyph.clear()
    for(const kind of a.kind==='sync'?['claude','codex']:[a.kind]){
      if(!marks[kind])continue
      const mount=a.kind==='sync'?group(glyph,kind==='claude'?-.5:.5,kind==='claude'?.22:-.22,0):glyph
      if(mount!==glyph)mount.scale.set(.59,.59,1)
      const m=put(mount,marks[kind],rim,0,0,0)
      const cut=put(mount,marks[kind],crest[kind],0,.008,.034)
      m.userData.lensSurface=cut.userData.lensSurface=true
      m.scale.set(1.007,1.007,.27)
      // A thin pad of ceramic ink below the cast. Its reflected image
      // stays with the emblem when the badge separates into three layers.
      const foil=put(mount,marks[kind],underprint,.001,.006,-.016)
      foil.scale.set(.927,.927,.044)
    }
    const c=tag.image.getContext('2d')
    c.clearRect(0,0,1024,224)
    c.fillStyle='#f9fbff';c.font='bold 193px Arial';c.fillText(a.number,0,186,262)
    c.fillRect(287,40,2,146)
    c.font='bold 64px Arial';c.fillText(a.kind.toUpperCase(),345,98)
    c.font='bold 52px Arial';c.fillText(a.group?'PROFILES':a.count+' SESSIONS',345,168,391)
    c.fillStyle='#e5edff'
    for(let i=0;i<13;i++)c.fillRect(803+i*16,52,3+(i*i)%10,120)
    tag.needsUpdate=true
    signal.color.set(a.running?0x4cf2bc:0x777b80)
  }
  return {holder,cards,parts,set}
}


// A DOM surface is a physical plane in the same world as the meshes. The
// browser divides by clip W, so text selection and pointer hits follow it too.
export function bounds(el){
  let x=0,y=0
  for(let p=el;p;p=p.offsetParent){x+=p.offsetLeft;y+=p.offsetTop}
  for(let p=el.parentElement;p;p=p.parentElement){x-=p.scrollLeft;y-=p.scrollTop}
  const w=el.offsetWidth,h=el.offsetHeight
  return {x:x+w/2,y:y+h/2,w,h}
}
export async function createSpace(canvas,invalidate){
  const scene=new T.Scene()
  const neutral=new T.PerspectiveCamera(40,1,.06,140)
  const camera=neutral.clone()
  let renderer
  const depth=11
  let width,height,focal,playback=false,restoreTimer=0,sharpen=false
  // Start the account read and commit the interface before initializing D3D.
  lightTracks(1)
  await new Promise(done=>{
    const limit=setTimeout(done,80)
    requestAnimationFrame(()=>{clearTimeout(limit);setTimeout(done,0)})
  })
  try{
    renderer=new T.WebGLRenderer({canvas,antialias:true,alpha:true,preserveDrawingBuffer:true,powerPreference:'high-performance'})
    lightTracks(2)
    lights(scene)
    renderer.capabilities.getMaxAnisotropy()
    resize()
    ;[marks.claude,marks.codex]=await Promise.all([emblem('claude.svg',720),emblem('codex-glyph.svg',280)])
  }catch(e){
    console.warn('Relay · vector view',e)
    renderer=null
    document.body.classList.add('flat')
  }
  lightTracks(3)
  const fittings={group,paint,ink,put,bevel,panel,texture,graphic,steel,rim,carbon,black,porcelain,yellow,white}
  let archive,opening,warmed=false,preparing=false,prepared=false
  function restDensity(width,height){
    // Resolve at native density on high-DPI monitors. Mild oversampling on
    // standard-density displays keeps small type on the plate legible.
    return Math.min(Math.max(1.36,devicePixelRatio),2,Math.sqrt(3686400/(width*height)))
  }
  const capture=renderer&&opticalPass(renderer,()=>playback,restDensity)
  const print=renderer&&tear(renderer,texture)
  const hero=badge(scene),target=badge(scene,false)

  let homePass,ready=false,generation=0,registered=''
  function prepare(memory){
    lightTracks(4)
    // Queue both color variants now. WebGLRenderer.compileAsync only waits
    // for the last program on each material, not both render targets.
    archive??=vault(scene,fittings)
    const maps=new Set([wallMap,floorMap,shadow.material.map,archive.backdrop])
    const collect=o=>{if(o.material?.map)maps.add(o.material.map)}
    hero.holder.traverse(collect)
    target.holder.traverse(collect)
    if(!memory)archive.stageKit('project').mount.visible=false
    archive.holder.visible=true
    const show=hero.holder.visible
    hero.holder.visible=true
    try{
      renderer.compile(scene,camera)
      capture(scene,camera,true,'queue')
    }finally{archive.holder.visible=!!memory;hero.holder.visible=show}

    // WebGL may still be transferring the canvases after the JS side has
    // returned. Let the driver finish uploads before querying the first draw.
    const gl=renderer.getContext(),epoch=++generation
    // Build a single library model per task. The first one shares the
    // shader compilation pass with the badge while the others are staged.
    const kits=['project','global','default','skills','agents','file']
    let queue
    homePass=new Promise(done=>{
      let fence,programs
      const until=performance.now()+2100
      function step(){
        if(epoch!==generation||gl.isContextLost())return done()
        try{
          if(performance.now()<until){
            if(kits.length){
              const kit=archive.stageKit(kits.shift())
              kit.mount.traverse(collect)
              if(!archive.holder.visible)kit.mount.visible=false
              if(!kits.length){
                const visible=archive.holder.visible
                archive.holder.visible=true
                try{
                  renderer.compile(scene,camera)
                  capture(scene,camera,true,'queue')
                }finally{archive.holder.visible=visible}
                lightTracks(5)
                fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0)
                gl.flush()
              }
              return setTimeout(step,2)
            }
            // Spread large maps across uploads. Submitting the whole vault
            // in one batch can starve the compositor on integrated graphics.
            if(!queue&&fence){
              if(gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED)return setTimeout(step,9)
              gl.deleteSync(fence);fence=null
            }
            queue??=[...maps].sort((a,b)=>a.image.width*a.image.height-b.image.width*b.image.height)
            if(queue.length){
              let pixels=0
              while(queue.length&&pixels<1179648){
                const map=queue.shift()
                renderer.initTexture(map)
                pixels+=map.image.width*map.image.height
              }
              if(!queue.length)lightTracks(6)
              return setTimeout(step,4)
            }
            if(!fence){
              fence=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0)
              gl.flush()
            }
            if(fence&&gl.clientWaitSync(fence,0,0)===gl.TIMEOUT_EXPIRED)return setTimeout(step,14)
            if(renderer.info.programs.some(p=>p.isReady?.()===false))return setTimeout(step,16)
            // ANGLE also resolves the attribute and uniform locations lazily.
            // Ask the bundled Three renderer for those after the GPU fence,
            // in small slices. No readback or extra draw to the live canvas.
            programs??=renderer.info.programs.slice()
            const slice=performance.now()+4
            while(programs.length&&performance.now()<slice)programs.pop().getUniforms?.()
            if(programs.length)return setTimeout(step,4)
          }
        }catch(error){
          // Preloading is optional. The regular draw can still initialize it.
          console.warn('Relay · warmup',error)
        }
        if(fence)gl.deleteSync(fence)
        lightTracks(7)
        ready=true
        invalidate()
        done()
      }
      setTimeout(step,0)
    })
  }

  if(renderer)canvas.addEventListener('webglcontextrestored',()=>{
    generation++
    registered=''
    warmed=preparing=prepared=ready=false;homePass=undefined
    document.body.classList.add('priming')
    document.body.classList.remove('flat')
    resize()
    invalidate()
  })
  const ground=group(scene,0,-3.18,0)
  const shadow=graphic(ground,7,4.2,0,.003,0,texture(512,512,(c,w,h)=>{
    const g=c.createRadialGradient(256,256,4,256,256,245)
    g.addColorStop(0,'#161b286b');g.addColorStop(.4,'#131c2c38');g.addColorStop(1,'#24304100')
    c.fillStyle=g;c.fillRect(0,0,w,h)
  }))
  shadow.rotation.x=-Math.PI/2
  // A continuous, softly lit architectural cove, with a single inlaid stripe.
  const wallMap=texture(3072,2048,(c,w,h)=>{
    const g=c.createLinearGradient(0,0,0,h)
    for(const [k,color] of [[0,'#abb1b9'],[.41,'#e6eaee'],[.63,'#fdfdfc'],[.81,'#e8eaec'],[1,'#a7adb6']])g.addColorStop(k,color)
    c.fillStyle=g;c.fillRect(0,0,w,h)
    for(let k=0;k<w;k+=252){
      c.fillStyle='#2030480f';c.fillRect(k,0,1.5,h)
      c.fillStyle='#ffffff70';c.fillRect(k+2,0,2,h)
      for(let y=0;y<h;y+=252){
        c.fillStyle='#16233426';c.fillRect(k-5,y,11,1.5);c.fillRect(k,y-5,1.5,11)
      }
    }
    c.translate(1536,1080)
    c.rotate(.44)
    c.fillStyle='#ffffff7e';c.fillRect(-460,-1600,520,3300)
    c.fillStyle='#1a253305';c.fillRect(-634,-1200,154,2500)
    c.fillStyle='#171f301c';c.fillRect(-475,-1200,2,2500)
    c.fillStyle='#1017260f';c.fillRect(90,-1600,78,3300)
    const trace=c.createLinearGradient(0,-560,0,420)
    trace.addColorStop(0,'#ffda0000');trace.addColorStop(.25,'#ffda00');trace.addColorStop(.85,'#ffda00');trace.addColorStop(1,'#ffda0000')
    c.fillStyle=trace;c.fillRect(94,-560,9,980)
    c.fillStyle='#faffff';c.fillRect(82,-1600,6,3300)
  })
  const wall=graphic(scene,55,36.67,0,1,-8.5,wallMap)
  wall.material.transparent=false;wall.material.depthWrite=true
  wall.rotation.y=-.16
  const floorMap=texture(2048,2048,(c,w,h)=>{
    c.fillStyle='#e9ecee';c.fillRect(0,0,w,h)
    for(let i=0;i<w;i+=128){
      c.fillStyle='#17263914';c.fillRect(i,0,1,h);c.fillRect(0,i,w,1)
    }
    c.fillStyle='#ffffff9e';c.fillRect(512,0,250,h)
    c.fillStyle='#f9fafb';c.fillRect(930,0,25,h)
    const g=c.createLinearGradient(0,0,0,h)
    g.addColorStop(0,'#fff');g.addColorStop(.37,'#ffffffa2');g.addColorStop(.49,'#ffffff22');g.addColorStop(1,'#939daa99')
    c.fillStyle=g;c.fillRect(0,0,w,h)
  })
  const floor=graphic(scene,44,44,0,-3.4,0,floorMap)
  floor.material.transparent=false;floor.material.depthWrite=true;floor.rotation.x=-Math.PI/2
  const axis=new T.Group()
  function resize(){
    width=innerWidth;height=innerHeight
    focal=Math.max(width*.74,height*1.13)
    for(const c of [camera,neutral]){
      c.fov=Math.atan(height*.5/focal)*2/rad;c.aspect=width/height;c.updateProjectionMatrix()
    }
    neutral.position.set(-1.68,-1.67,10.74).normalize().multiplyScalar(depth)
    neutral.lookAt(0,0,0);neutral.updateMatrixWorld()
    // Spend the sample budget on motion during playback. The static card
    // and archive regain the full supersampled buffer after the UI lands.
    const ratio=playback
      ?Math.min(Math.max(1,devicePixelRatio*1.06),2,Math.sqrt(1104000/(width*height)))
      :restDensity(width,height)
    if(renderer&&(canvas.width!==Math.floor(width*ratio)||canvas.height!==Math.floor(height*ratio)))
      renderer.setDrawingBufferSize(width,height,ratio)
  }
  if(width!==innerWidth||height!==innerHeight)resize()
  function anchor(g,b,d,rx,ry,rz,scale){
    const dist=depth-d
    g.position.set((b.x-width/2)*dist/focal,(height/2-b.y)*dist/focal,-dist)
    g.position.applyQuaternion(neutral.quaternion).add(neutral.position)
    g.quaternion.copy(neutral.quaternion)
    g.rotateY(ry*rad);g.rotateX(rx*rad);g.rotateZ(rz*rad)
    g.scale.setScalar(dist*scale/focal)
    g.updateMatrixWorld(true)
  }
  function surface(el,b,pose,delta=0,tilt=0){
    if(!el||!b.w||!b.h)return
    const [rx,ry,rz,z]=pose
    const gain=width<800?.28:width<1030?.72:1
    anchor(axis,b,z,rx*gain,(ry+tilt)*gain,rz*gain,1)
    if(delta){
      axis.position.add(new T.Vector3(0,0,delta).applyQuaternion(neutral.quaternion))
      axis.updateMatrixWorld(true)
    }
    const clip=camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).multiply(axis.matrixWorld).elements
    const m=[]
    for(let i=0;i<16;i+=4){
      const s=(i===4?-1:1)/clip[15],w=clip[i+3]
      m.push((clip[i]*width/2+(width/2-b.x)*w)*s,(-clip[i+1]*height/2+(height/2-b.y)*w)*s,
        (i===12?0:-w*focal)*s,w*s)
    }
    // Limit travel at the viewport edges, while keeping each plane's perspective.
    // Move the whole projected plane in homogeneous coordinates.
    const top=el.closest('header,footer'),home=el.matches('.active,.rail,.module-tools,dialog')
    if(top||home){
      const xs=[],ys=[]
      for(const u of [-b.w/2,b.w/2])for(const v of [-b.h/2,b.h/2]){
        const denom=m[3]*u+m[7]*v+1
        xs.push(b.x+(m[0]*u+m[4]*v+m[12])/denom)
        ys.push(b.y+(m[1]*u+m[5]*v+m[13])/denom)
      }
      const mx=width*(width<800?.018:el.matches('.active,.rail')?.04:.034)
      const my=height*(height<650?.017:.026)
      const offset=(v,margin,size)=>Math.max(0,margin-Math.min(...v))+Math.min(0,size-margin-Math.max(...v))
      const dx=offset(xs,mx,width)
      const dy=top||width>=800||el.matches('dialog')?offset(ys,my,height):0
      for(let k=0;k<=12;k+=4){m[k]+=dx*m[k+3];m[k+1]+=dy*m[k+3]}
    }
    const v='matrix3d('+m.map(a=>Math.round(a*1e8)/1e8).join(',')+')'
    if(el.style.transform!==v)el.style.transform=v
  }
  function look({yaw,pitch,roll,radius,x,y}){
    const r=depth*radius
    camera.position.set(Math.sin(yaw*rad)*r*Math.cos(pitch*rad),r*Math.sin(pitch*rad),Math.cos(yaw*rad)*r*Math.cos(pitch*rad))
    camera.position.x+=x;camera.position.y+=y
    camera.lookAt(x*.17,y*.16,0)
    camera.rotateZ(roll*rad)
    camera.updateMatrixWorld(true)
  }
  const tmp=new T.Vector3()
  function position(g){
    tmp.setFromMatrixPosition(g.matrixWorld).project(camera)
    return {x:(tmp.x+1)*width*.5,y:(1-tmp.y)*height*.5}
  }
  function draw(p,a,b){
    if(!renderer)return []
    const {box,unit,turn,tilt,bank,fan,bump,slide,duo,spread,hover}=p
    if(p.preflight&&!p.plate){
      clearTimeout(restoreTimer);restoreTimer=0;sharpen=false
      if(!playback){playback=true;resize()}
      if(warmed)print.pages()
    }
    if(!p.cue&&opening){
      opening.clear();print.release()
      // Resize and redraw in the same frame. A replay cancels this timer.
      if(playback&&sharpen){playback=sharpen=false;resize()}
      if(playback&&!restoreTimer)restoreTimer=setTimeout(()=>{
        restoreTimer=0;sharpen=true;invalidate()
      },680)
    }
    if(!p.cue)floor.visible=!p.memory
    if(p.memory){
      archive??=vault(scene,fittings)
      p.memory.port=archive.set(p.memory,anchor)
    }
    if(archive)archive.holder.visible=!!p.memory
    const show=unit>1
    hero.holder.visible=show
    target.holder.visible=!!duo
    ground.visible=show&&!duo
    wall.material.opacity=1
    wall.position.x=0
    wall.material.map=p.memory?archive.backdrop:wallMap
    if(show){
      // A delayed index must not leave the emblem's shader uncompiled.
      // The card is hidden until a real account is available at the gate.
      if(!a&&p.preflight&&!hero.parts.glyph.children.length)
        hero.set({kind:'claude',number:'00',count:0,notes:0,running:false})
      hero.set(a)
      anchor(hero.holder,box,slide,tilt,turn,bank,unit)
      for(const [i,g] of hero.cards.entries()){
        const k=fan
        if(i)hero.parts.legends[i-1].material.opacity=k
        const reveal=i===0?0:i===1?.17:-.13
        g.position.set(i*(.156+bump*.15)*(1-k)+k*(i===1?.45:-.28),
          i*.046*(1-k)+k*(1-i)*1.97+hover[i]*.14,
          (-i*(.151+bump*.19))*(1-k)+k*(1-i)*1.65)
        g.rotation.set(k*reveal*.45,-k*.12,(i*-.11-bump*.1*i)*(1-k)+k*reveal)
        g.scale.setScalar(1+hover[i]*.035)
        g.visible=!duo||!i
      }
      shadow.material.opacity=spread*(1-.24*bump)
      ground.position.x=hero.holder.position.x
      shadow.scale.setScalar(1.02-.16*fan-.14*bump)
    }
    if(duo){
      target.set(b)
      anchor(target.holder,duo,-slide,tilt,-turn, -bank,unit)
    }
    if(!warmed&&!homePass&&(!(p.cue||p.plate)||p.preflight)){
      if(!hero.parts.glyph.children.length)hero.set({kind:'claude',number:'00',count:0,notes:0,running:false})
      prepare(p.memory)
    }
    // No camera path or render-scale change during the live opening. Once
    // the glass has been ray-sampled, the plotter only needs the projected
    // card edges. WebGL keeps the same live framebuffer on the compositor.
    if(p.plate){
      if(!ready&&homePass)return null
      const key=[a?.kind,a?.number,a?.count,a?.running,a?.notes,width,height,canvas.width,
        box.x,box.y,unit,turn,tilt,bank,slide].join('/')
      if(registered!==key){
        capture(scene,camera,show)
        renderer.render(scene,camera)
        const matrix=camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse)
        const screens=hero.cards.map(card=>matrix.clone().multiply(card.matrixWorld).elements.slice())
        setExposure(canvas,screens,width,height,a)
        registered=key
        lightTracks(8)
        // Publish the last reading, then start all eight strokes on a
        // fresh browser tick, after the one cold readback has completed.
        if(p.preflight){invalidate();return null}
      }
      developPlate(p.plate,p.hold)
      return hero.cards.map(position)
    }
    if(registered){registered='';closePlate()}
    if(!p.cue&&!ready&&!warmed)return []
    if(p.cue&&show){
      opening??=assembly({hero,scene,wall,floor,shadow,camera,neutral,texture,graphic,panel,fittings})
      opening.run(p,width,height,focal)
      if(p.preflight&&preparing)return null
      if(!warmed){
        // A compiled program can still block on ANGLE's first use of its
        // framebuffer and blend state. Exercise the *actual* landing scene
        // in both passes under the primer, before swapping to the ink shaders.
        if(p.preflight&&prepared){
          opening.clear()
          for(const card of hero.cards)card.visible=true
          try{
            capture(scene,camera,true)
            renderer.setScissor(0,0,4,4)
            renderer.setScissorTest(true)
            renderer.render(scene,camera)
          }finally{renderer.setScissorTest(false)}
          opening.run(p,width,height,focal)
        }
        // Compile the hidden material variants while the blueprint is on
        // screen. This also preloads the home scene for the final camera move.
        const hidden=[]
        for(const obj of [wall,floor]){
          renderer.initTexture(obj.material.map)
          if(!obj.visible){hidden.push(obj);obj.visible=true}
        }
        hero.holder.traverse(o=>{
          if(!o.visible){hidden.push(o);o.visible=true}
          if(o.material?.map)renderer.initTexture(o.material.map)
        })
        // Compile both output formats before the first draw. Do not block the
        // skip control on synchronous shader link status. The film renderer
        // runs without this preflight because its clock is stepped manually.
        if(p.preflight&&!prepared){
          preparing=true
          let pending
          try{
            pending=Promise.all([renderer.compileAsync(scene,camera),
              capture(scene,camera,true,true),print.prepare(),homePass])
          }finally{for(const o of hidden)o.visible=false}
          const timeout=new Promise(done=>setTimeout(done,2100))
          Promise.race([pending,timeout]).catch(()=>{}).then(()=>{
            prepared=true;preparing=false
            invalidate()
          })
          return null
        }
        warmed=true
        // The graphics driver may finish linking a program only on its first
        // draw. Submit both render targets before starting the camera clock.
        try{
          capture(scene,camera,true)
          renderer.setScissor(0,0,4,4)
          renderer.setScissorTest(true)
          print.prime()
          renderer.render(scene,camera)
        }finally{
          renderer.setScissorTest(false)
          for(const o of hidden)o.visible=false
        }
      }
    }
    capture(scene,camera,!!p.memory||(show&&(!p.cue||p.cue.shot>0)))
    if(p.cue&&show)print.draw(scene,camera,p.cue)
    else renderer.render(scene,camera)
    if(p.memory?.port)p.memory.port=position(p.memory.port)
    return hero.cards.map(position)
  }
  function hit(x,y){
    const from=camera.position
    const ray=new T.Vector3(x/width*2-1,1-y/height*2,.5).unproject(camera).sub(from).normalize()
    let nearest=Infinity,result=-1
    for(const [i,card] of hero.cards.entries()){
      const a=card.worldToLocal(from.clone()),dir=card.worldToLocal(from.clone().add(ray)).sub(a)
      const t=-a.z/dir.z
      if(t>0&&t<nearest&&Math.abs(a.x+dir.x*t)<1.32&&Math.abs(a.y+dir.y*t)<2){nearest=t;result=i}
    }
    return result
  }
  // The framebuffer persists so the transition can copy the frame that
  // was actually presented. Never resubmit the scene in a click handler.
  function fadeScene(){
    if(!renderer||(!ready&&!warmed))return
    const layer=document.createElement('canvas')
    layer.width=canvas.width;layer.height=canvas.height
    layer.className='sceneFade'
    layer.getContext('2d').drawImage(canvas,0,0)
    canvas.parentNode.querySelector('.sceneFade')?.remove()
    canvas.after(layer)
    layer.animate([{opacity:1},{opacity:0}],{duration:186,easing:'ease-out',fill:'forwards'}).finished.then(()=>layer.remove(),()=>layer.remove())
    setTimeout(()=>layer.remove(),290)
  }
  return {resize,draw,look,surface,hit,fadeScene}
}
