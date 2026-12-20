import {underlay} from './crown.js'
import {contour} from './refraction.js'
import {crystal,spectral} from './prism.js'
import * as T from './engine.js'
import {sat,curve,lerp,release} from './sequence.js'

const slate=0x798798,pearl=0x212936,gold=0xffc400
const corners=[[-1.32,-1.75],[-1.32,1.93],[-1.26,1.99],[1.08,1.99],
               [1.32,1.75],[1.32,-1.93],[1.26,-1.99],[-1.08,-1.99]]

// A pen makes round trips between points in model space. Each stroke, cursor
// or registration pin is a solid instance with its own orientation and depth.
export function plotter(group,count){
  const mesh=new T.InstancedMesh(new T.BoxGeometry(1,1,1),new T.MeshBasicMaterial(),count)
  mesh.frustumCulled=false
  group.add(mesh)
  const dummy=new T.Group(),up=new T.Vector3(0,1,0),d=new T.Vector3(),color=new T.Color()
  let n=0
  let weight=1
  function line(x,y,z,X,Y,Z,r,c){
    r*=weight
    if(r<.0001||n>=count)return
    d.set(X-x,Y-y,Z-z)
    const length=d.length()
    if(length<.0001)return
    dummy.quaternion.setFromUnitVectors(up,d.multiplyScalar(1/length))
    dummy.position.set((x+X)/2,(y+Y)/2,(z+Z)/2)
    dummy.scale.set(r,length,r);dummy.updateMatrix()
    mesh.setMatrixAt(n,dummy.matrix);mesh.setColorAt(n++,color.setHex(c))
  }
  function dot(x,y,z,r,c){
    line(x,y,z-r/2,x,y,z+r/2,r,c)
  }
  function loop(path,amount,z,r,c,offset=0){
    for(let i=0;i<path.length;i++){
      const [x,y]=path[(i+offset)%path.length],[X,Y]=path[(i+1+offset)%path.length]
      const u=sat(amount*path.length-i)
      if(!u)break
      const a=lerp(x,X,u),b=lerp(y,Y,u)
      line(x,y,z,a,b,z,r,c)
      if(u<1)dot(a,b,z,.038,gold)
    }
  }
  function finish(){
    mesh.visible=n>0
    if(n){
      mesh.count=n
      mesh.instanceMatrix.needsUpdate=true
      mesh.instanceColor.needsUpdate=true
    }
    n=0
  }
  return {line,dot,loop,finish,weight:w=>weight=w}
}
function blueprint(c,w,h){
  const a='#4450619c',b='#2b3749cb'
  c.translate(w/2,h/2)
  function rule(x,y,X,Y,color,r=1){
    c.beginPath();c.moveTo(x,y);c.lineTo(X,Y)
    c.lineWidth=r;c.strokeStyle=color;c.stroke()
  }
  for(let i=-16;i<=16;i++){
    const x=i*72
    rule(x,-1100,x,1100,i%4?'#49577535':'#51658062')
    rule(-1300,x,1300,x,i%4?'#49577535':'#51658062')
    for(let j=-8;j<=8;j++){
      if(i%2)continue
      const y=j*144
      rule(x-6,y,x+6,y,a,2);rule(x,y-6,x,y+6,a,2)
    }
  }
  c.font='500 15px monospace'
  for(let i=-10;i<=10;i++){
    const x=i*72
    rule(x,604,x,614,b,2);rule(411,x,421,x,b,2)
    if(i%2===0){c.fillStyle=b;c.fillText(String(i*25),x+6,638)}
  }
  for(const x of [-380,380])rule(x,-818,x,808,b,1.4)
  for(const y of [-573,573])rule(-999,y,999,y,b,1.4)
  for(let i=0;i<8;i++){
    c.beginPath();c.arc(0,0,291+i%2*13,i*Math.PI/4,i*Math.PI/4+.63)
    c.lineWidth=i%2?1:2;c.strokeStyle=a;c.stroke()
  }
  for(let i=0;i<120;i++){
    c.save();c.rotate(i*Math.PI/60)
    rule(320,0,i%5?326:338,0,i%5?a:b,i%5?1:3)
    c.restore()
  }
  c.font='bold 18px monospace';c.fillStyle='#2a3648'
  c.fillText('RLY   /   264   ×   398',-365,-601)
  c.fillText('X  +',700,-16);c.fillText('Y  +',12,-748)
  c.fillStyle='#ffe000';c.fillRect(247,-617,119,18)
}
// Coordinates from the three paths in Relay's own mark.svg.
export const facets=[
  [[1,28],[22,5],[36,5],[15,28]],
  [[26,23],[42,6],[47,18],[31,35],[17,35],[26,25]],
  [[12,32],[26,32],[15,44],[1,44]]
].map(path=>path.map(([x,y])=>[(x-24)*.048,(24-y)*.048]))

function monogram(holder){
  const coat={value:-2}
  contour('relay',facets.slice(0,2))
  contour('amber',facets.slice(2))
  holder.userData.lensSurface=true
  function machined(color,role=''){
    const m=crystal(color,.237,.32,.67)
    m.customProgramCacheKey=()=>'relay-mill-2'+role
    m.onBeforeCompile=s=>{
      spectral(s,role);s.uniforms.uMill=coat
      s.vertexShader='varying vec3 vStock;\n'+s.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        vStock=transformed;
      `)
      s.fragmentShader='varying vec3 vStock;\nuniform float uMill;\n'+s.fragmentShader
        .replace('#include <clipping_planes_fragment>',`
          #include <clipping_planes_fragment>
          float row=floor(vStock.y*52.);
          float melt=uMill-dot(vStock.xy,vec2(.86,-.44))-.16*vStock.z;
          melt+=.012*sin(row*16.);
          if(melt<0.)discard;
        `).replace('#include <opaque_fragment>',`
          float head=1.-smoothstep(0.,.025,melt);
          float ring=length(vStock.xy+vec2(1.26,-.28));
          float flute=sin(436.*ring)*.004;
          float fine=1.-smoothstep(.002,.013,fwidth(ring));
          float travel=.16*exp(-18.*abs(vStock.x+.4*vStock.y-uMill+.64));
          outgoingLight=outgoingLight*(.96+flute*fine)+travel*.34;
          outgoingLight+=.14*exp(-4.5*abs(melt-.73));
          outgoingLight=mix(outgoingLight,vec3(1.,.76,.001),head);
          #include <opaque_fragment>
        `)
    }
    return m
  }
  const face=machined(0x53808b,'relay'),accent=machined(0xffcb03,'amber')
  const plates=facets.map((path,i)=>{
    const part=new T.Group()
    holder.add(part)
    const shape=new T.Shape()
    path.forEach(([x,y],j)=>j?shape.lineTo(x,y):shape.moveTo(x,y))
    shape.closePath()
    const geom=new T.ExtrudeGeometry(shape,{depth:.14,bevelSize:.013,bevelThickness:.019,bevelSegments:6})
    const mesh=new T.Mesh(geom,i===2?accent:face)
    mesh.position.z=-.098
    part.add(mesh)
    return part
  })
  function trace(pen,q){
    const {t,outline,metal,split}=q
    coat.value=lerp(-1.66,1.76,metal)
    const loose=1-curve(2.65,2.949,t)
    for(const [i,part] of plates.entries()){
      const z=[.31,-.135,.05][i]*loose+(i===2?.196:0)+[.033,-.047,.007][i]*q.optical
      part.position.set(0,0,z)
      if(split>0||!loose)continue
      const path=facets[i]
      const p=sat(1.22*outline-.105*i)
      pen.loop(path,p,z+.064,.010*loose,i===2?gold:pearl)
      pen.loop(path,sat(p*1.2-.2),z-.178,.006*loose,slate,1)
      const hatch=(1-curve(2.54,2.935,t))*curve(1.8,2.31,t)
      for(const [j,[x,y]] of path.entries()){
        const [u,v]=path[(j+1)%path.length]
        const f=release(1.69+j*.053,2.88+j*.05,t)
        const a=x*(1+.48*(1-f)),b=y*(1+.43*(1-f))
        pen.line(a-.049,b,z+.084,a+.049,b,z+.084,.006*loose,pearl)
        pen.line(a,b-.049,z+.084,a,b+.049,z+.084,.006*loose,pearl)
        pen.dot(a,b,z+.084,.038*loose,gold)
        pen.line(x,y,z-.18,x,y,z+.06,.005*loose,pearl)
        pen.line(x,y,z-.18,u,v,z+.06,.003*hatch,slate)
        pen.line(x,y,z+.06,0,0,-.21,.002*hatch,slate)
        for(let k=0;k<38;k++){
          const h=k/38,seed=(j*91+i*37+k*23)%79/79
          const flight=1-curve(1.55+seed*.6,2.71+seed*.41,t)
          const X=lerp(x,u,h)+(seed-.33)*flight*.54
          const Y=lerp(y,v,h)+(h-.46)*flight*.81
          const Z=z+.057+flight*(.13+seed*.76)
          pen.dot(X,Y,Z,(k%5?.008:.018)*loose,k%11?pearl:gold)
          if(k%5===0)pen.line(X,Y,Z,X,Y,Z+flight*.55,.003,gold)
        }
      }
    }
  }
  return {trace,plates}
}


// After the edit to the account card, reuse the exact sampled contours
// that the mesh extruder uses, including the holes of the Codex mark.
function engraver(pen,glyph,q){
  const loops=glyph.children[0]?.geometry.userData.contours
  if(!loops||q.t<5.025||q.t>6.57)return
  const z=glyph.position.z+.108
  const k=curve(5.237,5.96,q.t),fade=1-curve(6.05,6.54,q.t)
  for(const [i,path] of loops.entries()){
    const end=Math.floor(sat(k*1.18-.08*i)*path.length)
    const jump=path.length>100?3:1
    for(let j=0;j<end;j+=jump){
      const [x,y]=path[j],[X,Y]=path[Math.min(j+jump,path.length)%path.length]
      pen.line(x,y+.17,z,X,Y+.17,z,.009*fade,j<end-13?pearl:gold)
      if(j%12===0){
        pen.dot(x,y+.17,z,.017*fade,gold)
        pen.line(x,y+.17,z,x,y+.17,z+.115,.002*fade,slate)
      }
    }
    if(end>0&&end<path.length){
      const [x,y]=path[end]
      pen.dot(x,y+.17,z,.038,gold)
      pen.line(x-.11,y+.17,z,x+.11,y+.17,z,.003,gold)
      pen.line(x,y+.06,z,x,y+.28,z,.003,gold)
    }
  }
}
function cage(pen,q){
  const {t,draw}=q
  for(let k=0;k<4;k++){
    const depth=(1.5-k)*(.29+(1-draw)*.41)
    const delta=1-curve(.07*k,1.74,t)
    const pts=corners.map(([x,y])=>[x*(1+.51*delta),y*(1+.32*delta)])
    pen.loop(pts,sat(.084+draw*1.16-k*.074),depth,k===1?.014:.006,[pearl,gold,slate,pearl][k],k*2)
    for(const [j,[x,y]] of pts.entries()){
      const r=.036+.009*(1-draw)
      pen.dot(x,y,depth,k%2?.024:.012,k%2?gold:pearl)
      if(j%2===0)continue
      pen.line(x-r,y,depth,x+r,y,depth,.005,pearl)
      pen.line(x,y-r,depth,x,y+r,depth,.005,pearl)
      pen.line(x,y,depth,x,y,depth-1.52*delta-.29,.003,slate)
    }
  }
  for(let i=0;i<144;i++){
    const x=i%2?1.32:-1.32,y=(Math.floor(i/2)-35.5)*.048
    const f=release(.004*(i%7)*11,1.27+(i%23)*.016,t)
    const u=(1-f)*((i*193)%47)/47
    const z=.13+u*2.71
    const X=x*(1+u*.26)
    pen.line(X,y,z,X,y,z-.26-u*.54,i%8?.004:.01,i%11?slate:gold)
    pen.dot(X,y,z,i%8?.013:.027,i%6?pearl:gold)
  }
  for(let i=0;i<54;i++){
    const x=(i-26.5)*.046
    const y=(i%8)*.026
    const d=curve(.39+i*.009,1.56+i*.004,t)
    const height=lerp(-2.58-y,1.84,d)
    pen.line(x,height-.12-y,.158,x,height,.158,.007,i%5?pearl:gold)
    if(d>0)pen.line(x,-1.93,.11,x,height,.11,.002,slate)
  }
}
function detonation(pen,q){
  // Each arc is in the stack's XY plane. Axial travel makes its expanding
  // wave pass behind one plate and in front of the next.
  for(const [i,at] of [6.9,7.02,8.48].entries()){
    const a=sat((q.t-at)/(i<2?1.08:.54))
    if(a===0||a>=1)continue
    const r=(1-(1-a)**3)*(i===2?3.1:4.18)
    const z=i===0?-q.burst*2.7:i===1?.76:.28
    for(let k=0;k<120;k++){
      const p=k*Math.PI/60
      const x=Math.cos(p),y=Math.sin(p),e=p+.049
      const ink=k%10===0?gold:i===1?pearl:slate
      pen.line(x*r,y*r,z,Math.cos(e)*r,Math.sin(e)*r,z,.012*(1-a),ink)
      const size=(k%7?.065:.39)*a
      pen.line(x*r,y*r,z,x*(r+size),y*(r+size),z,.014*(1-a),ink)
    }
    for(let k=0;k<84;k++){
      const p=k*2.4,s=Math.sin(p),c=Math.cos(p),v=(k*17%37)/37
      const d=r*(.55+v)
      pen.line(s*d,c*d,z+v,s*(d+.14*v),c*(d+.14*v),z+v*1.17,.031*(1-a),k%5?slate:gold)
    }
  }
}
// Draw the writing head's two pilots on the actual cut perimeter.
function register(pen,q){
  const s=q.seconds
  if(!q.pilots.length)return
  const [x,y,z]=q.emitter
  const live=q.pilots[0].power
  const tick=(a,b,h,r,k)=>{
    pen.line(a-r,b,h,a+r,b,h,.006,k)
    pen.line(a,b-r,h,a,b+r,h,.006,k)
    pen.dot(a,b,h,.031,gold)
  }
  pen.weight(live)
  q.pilots.forEach(({X,Y,Z,top,bar},index)=>{
    const i=index?1:-1
    const col=i<0?0x4e77cd:0xf7c422
    pen.line(x,y,z,X,Y,Z,.0047,col)
    pen.line(x,y,z,X-.01*i,Y,Z,.0035,0xfff9e3)
    const a=lerp(1.076,1.297*i,bar)
    const b=lerp(1.971,top,bar)
    pen.line(1.076,1.971,Z,a,b,Z,.013,col)
    if(bar<.999)return
    pen.line(X,top,Z,X,Y,Z,.014,col)
    pen.line(X+i*.025,top,Z,X+i*.025,Y,Z,.005,pearl)
    for(let k=0;k<=54;k++){
      const v=top-k*.067
      if(v<Y)break
      const len=k%5===0?.066:.02
      pen.line(X+i*.046,v,Z,X+i*(.046+len),v,Z,.005,k%5===0?col:slate)
    }
    tick(X,Y,Z+.01,.091,pearl)
  })
  pen.weight(live*(1-curve(2.025,2.225,s)))
  tick(x,y,z,.122,pearl)
  pen.weight(1)
}

export function drawing(tools,texture,graphic){
  const pen=plotter(tools,3050)
  const ink=underlay(tools,facets,texture,graphic)
  const map=graphic(tools,9,7.5,0,0,-.91,texture(2592,2160,blueprint))
  const badge=new T.Group()
  tools.add(badge)
  const {trace,plates}=monogram(badge)
  function plot(q,hold,glyph){
    const {t,split,seconds:s}=q
    const aperture=curve(.777,1.411,s)*(1-curve(1.724,2.377,s))
    map.material.opacity=.968-.214*aperture-.917*curve(2.278,3.594,s)
    map.position.z=-.79
    map.visible=map.material.opacity>.001
    badge.visible=t>1.54&&split<1
    badge.scale.setScalar(Math.max(.0001,1-split))
    badge.position.set(...q.emitter)
    const drift=(.5-.5*Math.cos((hold||0)*2.32))*(1-curve(1.56,1.975,s))
    badge.rotation.set(-.032*drift,.081*drift,.202*split)
    if(t<2.21){pen.weight(1-curve(1.35,2.21,t));cage(pen,q)}
    pen.weight(curve(1.54,1.99,t))
    if(badge.visible)trace(pen,q)
    ink(q,badge,plates)
    pen.weight(1)
    for(let k=0;k<3;k++){
      const w=q.frame*(1-.254*aperture)
      pen.loop(corners,curve(.035,.574,s),-.091-k*.155,(k===0?.006:.0029)*w,k?slate:pearl)
    }
    register(pen,q)
    if(t>4.9&&t<6.66)engraver(pen,glyph,q)
    if(t>6.87)detonation(pen,q)
    pen.finish()
  }
  return {plot}
}
