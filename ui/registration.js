// The opening uses the actual projected glass. No camera move, baked video,
// or frame-dependent randomness. All coordinates below are screen pixels.
import {curve,lerp,release,sat,cut} from './sequence.js'
const dark='#142135',gray='#637082',gold='#ffd200',blue='#204cdb',white='#ffffff'
const tau=2*Math.PI
const rnd=i=>{const v=Math.sin(i*85.734+17.27)*44271.391;return v-Math.floor(v)}
const frac=x=>x-Math.floor(x)
const at=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]
const plus=(p,v,t=1)=>[p[0]+v[0]*t,p[1]+v[1]*t]
const axis=(a,b)=>{
  const dx=b[0]-a[0],dy=b[1]-a[1],d=Math.hypot(dx,dy)||1
  return [dx/d,dy/d]
}
const normal=u=>[-u[1],u[0]]
const len=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
const layer=(width,height)=>{
  const c=document.createElement('canvas')
  c.width=Math.max(1,Math.round(width));c.height=Math.max(1,Math.round(height))
  return c
}
let field,c,base,w,h,d,S,origin,plate,active=false
function line(a,b,ink=dark,r=1,alpha=1){
  if(alpha<=.002)return
  c.globalAlpha=alpha
  c.lineWidth=Math.max(.45,r*S)
  c.strokeStyle=ink
  c.beginPath()
  c.moveTo(a[0],a[1]);c.lineTo(b[0],b[1]);c.stroke()
}
function chip(p,r,ink=dark,a=1){
  if(a<=0)return
  c.globalAlpha=a;c.fillStyle=ink
  const z=r*S;c.fillRect(p[0]-z*.5,p[1]-z*.5,z,z)
}
function cross(p,r,ink=dark,a=1){
  line([p[0]-r*S,p[1]],[p[0]+r*S,p[1]],ink,1,a)
  line([p[0],p[1]-r*S],[p[0],p[1]+r*S],ink,1,a)
}
function label(p,text,angle=0,ink=dark,a=1,sz=10,align='left'){
  if(a<=.02)return
  c.save();c.globalAlpha=a
  c.fillStyle=ink;c.font='bold '+Math.max(7,S*sz)+'px Mono, Consolas, monospace'
  c.translate(...p);c.rotate(angle)
  c.textAlign=align;c.textBaseline='middle';c.fillText(text,0,0)
  c.restore()
}
function init(){
  field??=document.getElementById('registration')
  if(!field)return false
  const density=Math.min(2,devicePixelRatio||1,Math.sqrt(8388608/(innerWidth*innerHeight)))
  if(base&&w===innerWidth&&h===innerHeight&&density===d)return true
  w=innerWidth;h=innerHeight;d=density;S=Math.max(.57,Math.min(2,h/900,w/1210))
  origin=[w*.478,h*.477]
  field.width=Math.round(w*d);field.height=Math.round(h*d)
  c=field.getContext('2d',{alpha:true})
  if(!c)return false
  base=layer(w*d,h*d)
  const b=base.getContext('2d',{alpha:false})
  b.scale(d,d)
  const fog=b.createRadialGradient(w*.5,h*.5,.04*h,w*.487,h*.457,Math.max(w*.61,h*.82))
  for(const [k,v] of [[0,'#fafbfc'],[.38,'#eff3f6'],[.72,'#dfe4e9'],[1,'#cbd2d9']])fog.addColorStop(k,v)
  b.fillStyle=fog;b.fillRect(0,0,w,h)
  // Silk fibres, registration dots and a raking light. The sheet is immobile.
  b.save();b.transform(1,0,-.355,1,0,0)
  for(const [x,opacity,size] of [[.132,.18,.023],[.265,.12,.009],[.748,.24,.135],[.863,.22,.013],[.93,.1,.05]]){
    const light=b.createLinearGradient(w*x,0,(x+size)*w,0)
    light.addColorStop(0,'#fff0');light.addColorStop(1,'rgba(255,255,255,'+opacity+')')
    b.fillStyle=light;b.fillRect(w*x,0,w*size,h)
  }
  b.restore()
  const pitch=26*S
  b.fillStyle='#24344723'
  for(let j=-20;j<=20;j++)for(let i=-46;i<=46;i++){
    const x=origin[0]+i*pitch,y=origin[1]+j*pitch
    if(x<0||x>w||y<0||y>h)continue
    b.fillRect(x,y,.97*S,.97*S)
    if(i%4===0&&j%4===0){
      b.fillRect(x-3*S,y,6*S,.71*S);b.fillRect(x,y-3*S,.71*S,6*S)
    }
  }
  const dust=layer(158,158),ink=dust.getContext('2d')
  ink.fillStyle='#0c153814'
  for(let i=0;i<2105;i++)ink.fillRect(rnd(i)*158,rnd(i+2376)*158,.73,.71)
  b.fillStyle=b.createPattern(dust,'repeat');b.fillRect(0,0,w,h)
  c.setTransform(d,0,0,d,0,0)
  return true
}
function paper(alpha=1){
  c.setTransform(1,0,0,1,0,0)
  if(alpha<1)c.clearRect(0,0,field.width,field.height)
  if(alpha>.001){c.globalAlpha=alpha;c.drawImage(base,0,0)}
  c.globalAlpha=1;c.setTransform(d,0,0,d,0,0)
}

// Eight physical tracks stay at the first frame's exact coordinates until
// the device is ready. A completed GPU milestone exposes one more track.
// A slow driver changes the time between readings, never the velocity of ink.
const arms=[]
const order=[0,4,2,6,1,5,3,7]
let lit=0
export function lightTracks(n){
  if(!arms.length)return
  lit=Math.max(lit,n)
  for(const [i,k] of order.entries()){
    const track=arms[k]
    track.style.opacity=i<lit?'1':String(.16+.17*lit/8)
    track.dataset.lit=i<lit?'1':'0'
  }
}
function arm(o,angle,reach){
  const raster=layer((1.47*reach+201*S)*d,146*S*d)
  const W=raster.width/d,H=raster.height/d
  raster.className='inbound'
  raster.setAttribute('aria-hidden','true')
  raster.style.cssText='position:absolute;pointer-events:none;transform-origin:0 50%;left:'+o[0]+
    'px;top:'+(o[1]-H/2)+'px;width:'+W+'px;height:'+H+'px;transform:rotate('+angle+'rad)'
  field.after(raster)
  arms.push(raster)
  const g=raster.getContext('2d')
  g.setTransform(d,0,0,d,0,raster.height/2)
  g.rotate(-angle);g.translate(-o[0],-o[1])
  return g
}
function resetRails(){
  const reading=lit
  endRails()
  mountRails(reading)
}
function endRails(){
  removeEventListener('resize',resetRails)
  for(const raster of arms)raster.remove()
  arms.length=0
  lit=0
}
function mountRails(reading){
  if(!init())return
  addEventListener('resize',resetRails)
  paper();gather(0,true)
  lightTracks(reading)
}
export function primeField(){
  if(!document.body.classList.contains('starting')||matchMedia('(prefers-reduced-motion: reduce)').matches)return
  try{mountRails(0)}catch{closePlate()}
}
function gather(s,priming=false){
  const contact=curve(0,.595,s),flash=curve(.445,.604,s)*(1-curve(.613,.773,s))
  const leave=1-curve(.542,1.019,s)
  if(!leave)return
  const o=origin,r=Math.max(h,w)*.74
  for(let k=0;k<8;k++){
    const a=k*tau/8+(k%2?-.092:0),u=[Math.cos(a),Math.sin(a)],v=normal(u)
    const major=k%2===0
    const reach=major?(k%4===0?w*.52:h*.5):Math.min(h*.64,w*.59)
    const strength=(major?1:.59)*leave
    line(o,plus(o,u,r),dark,.82,.19*strength)
    const saved=c
    if(priming)c=arm(o,a,reach)
    const main=reach*(1-curve(-.085,.553,s))
    for(let j=0;j<(major?17:7);j++){
      const N=k*49+j,phase=rnd(N)
      const lag=.02+.177*phase
      const start=reach*(.386+.77*phase)*(1-curve(-.116+lag*.35,.53+lag,s))
      const span=(27+147*rnd(N+184))*S*(1-curve(.528,.775,s))
      const p=plus(o,v,(j-(major?8:3))*S*(6.95-4*contact))
      const ink=j%6===0?gold:j%7===0?blue:dark
      const thick=j%8===0?3.6:.69+rnd(N+83)*1.02
      const alpha=strength*(.24+.74*rnd(N+79))
      line(plus(p,u,start+span),plus(p,u,start),ink,thick,alpha)
      if(j%2===0){
        chip(plus(p,u,start),j%4?3:6,ink,alpha)
        line(plus(p,u,start+span+4*S),plus(p,u,start+span+(7+8*phase)*S),ink,thick,alpha)
      }
      if(j%4===1){
        const n=plus(p,u,start+span*.2)
        label(n,((N*239)%4096).toString(16).toUpperCase().padStart(3,'0'),a,dark,alpha*.76,8)
      }
    }
    const front=plus(o,u,main)
    line(plus(front,v,-(major?38:16)*S),plus(front,v,(major?38:16)*S),dark,.9,.73*strength)
    line(front,plus(front,u,reach*.42),gold,2.3,strength)
    chip(front,7,dark,strength)
    c=saved
    for(let j=0;j<=12;j++){
      const p=plus(o,u,(67+j*21)*S)
      line(p,plus(p,v,(j%4?-3:-9)*S),gray,.9,.6*strength)
    }
  }
  const gap=(10+34*(1-contact))*S
  for(const i of [-1,1])for(const j of [-1,1]){
    const p=[o[0]+i*gap,o[1]+j*gap]
    line(p,[p[0]-i*7*S,p[1]],dark,2.3,leave)
    line(p,[p[0],p[1]-j*7*S],dark,2.3,leave)
  }
  cross(o,7+flash*43,dark,.94*leave)
  chip(o,8+flash*17,gold,leave)
  chip(o,3,dark,leave)
  if(flash>0){
    const glow=c.createRadialGradient(...o,0,...o,135*S)
    glow.addColorStop(0,'#fff');glow.addColorStop(.18,'#fff6c0a1');glow.addColorStop(1,'#fff0')
    c.globalAlpha=flash;c.fillStyle=glow;c.fillRect(o[0]-140*S,o[1]-140*S,280*S,280*S)
  }
}
function projector(m){
  return (x,y,z=.06)=>{
    const k=1/(x*m[3]+y*m[7]+z*m[11]+m[15])
    return [(.5+.5*k*(x*m[0]+y*m[4]+z*m[8]+m[12]))*w,
      (.5-.5*k*(x*m[1]+y*m[5]+z*m[9]+m[13]))*h]
  }
}
function corners(P,a,b,z=.06){return [P(-a,b,z),P(a,b,z),P(a,-b,z),P(-a,-b,z)]}
function panel(P,a,b,r,z=.06){
  const points=corners(P,a,b,z),path=new Path2D()
  const R=r*(len(points[0],points[1])/(4*a)+len(points[1],points[2])/(4*b))
  for(let i=0;i<4;i++){
    const v=points[i],l=points[(i+3)%4],q=points[(i+1)%4]
    const from=plus(v,axis(v,l),R),to=plus(v,axis(v,q),R)
    if(i===0)path.moveTo(...from)
    else path.lineTo(...from)
    path.quadraticCurveTo(...v,...to)
  }
  path.closePath()
  return path
}
function outline(path,ink,r,alpha,dash){
  if(alpha<.003)return
  c.globalAlpha=alpha;c.strokeStyle=ink;c.lineWidth=Math.max(.5,S*r)
  if(dash)c.setLineDash(dash)
  c.stroke(path);if(dash)c.setLineDash([])
}
function ruler(a,b,amount,direction,alpha,up){
  if(amount<.001||alpha<.004)return
  const u=axis(a,b),v=normal(u),mid=at(a,b,.5),extent=len(a,b)
  const L=up?Math.min(w*.267,h*.45):Math.min(w*.31,h*.56)
  const fade=alpha*(1-curve(.61,1,amount))
  const front=Math.min(extent*.5+L,(extent*.5+L)*amount)
  const l=plus(mid,u,-front),r=plus(mid,u,front)
  line(l,r,dark,.9,.47*alpha)
  line(plus(l,v,S*2),plus(r,v,S*2),blue,1,.49*fade)
  for(const sign of [-1,1]){
    const head=plus(mid,u,front*sign)
    const behind=plus(head,u,-sign*Math.min(front,118*S))
    line(behind,head,gold,2,fade)
    chip(head,6,dark,fade)
    if(front<extent*.5)continue
    const corner=sign>0?b:a,projected=front-extent*.5
    for(let j=1;j<=38;j++){
      const x=(5*j+18)*S
      if(x>projected)break
      const p=plus(corner,u,x*sign)
      line(p,plus(p,v,direction*S*(j%10===0?12:j%5===0?7:3.4)),dark,.82,
           (j%5?.44:.84)*alpha)
    }
    if(projected>21*S)cross(corner,5.2,dark,alpha)
  }
  const pos=at(a,b,.5)
  line(plus(pos,v,-5*S),plus(pos,v,5*S),dark,1.7,alpha)
}
function compass(s,hold){
  const {P,edges,paths,centre,scale}=plate
  // On a narrow window the real badge sits in the upper-right column.
  // Plot the two coordinates in order, carrying the ink from the original
  // contact point to the measured centre. The camera remains stationary.
  const offset=len(origin,centre)
  if(offset>58*S&&s<1.81){
    const mid=[centre[0],origin[1]]
    const lead=curve(.507,.699,s),rise=curve(.672,.855,s)
    const end=lead<1?at(origin,mid,lead):at(mid,centre,rise)
    const alpha=curve(.493,.577,s)*(1-curve(.939,1.35,s))
    const a=at(origin,mid,lead)
    line(origin,a,dark,1.36,alpha);line(a,end,dark,1.36,alpha)
    line(plus(origin,[0,-1],2*S),plus(a,[0,-1],2*S),gold,2.23,alpha)
    if(lead===1){
      line(plus(mid,[1,0],2*S),plus(end,[1,0],2*S),gold,2.23,alpha)
      cross(mid,10,dark,alpha);chip(mid,5.6,blue,alpha)
    }
    cross(end,13,dark,alpha);chip(end,9,gold,alpha);chip(end,3,dark,alpha)
    s-=.292*(1-curve(.875,1.806,s))
  }
  const wake=curve(.49,.699,s),shut=1-curve(4.45,4.847,s)
  if(!wake||!shut)return
  const energy=wake*shut
  const x=axis(P(-1,0),P(1,0)),y=axis(P(0,1),P(0,-1))
  const angle=Math.atan2(x[1],x[0])
  if(offset<=58*S)line(origin,centre,dark,.97,energy*(1-curve(.86,1.12,s)))
  const h0=release(.538,1.135,s),h1=release(.618,1.24,s)
  // The registration axis pivots once against the target tangent. It is
  // a pair of measuring tools, never a held camera or model transform.
  for(let k=0;k<2;k++){
    const a=k?Math.atan2(y[1],y[0]):angle
    const elapsed=k?h1:h0
    const mark=lerp(k?Math.PI/2:0,a,curve(.545+.113*k,1.02+.103*k,s))
    const v=[Math.cos(mark),Math.sin(mark)]
    const fraction=lerp(1,.22,curve(1.04,1.66,s))
    const f=energy*fraction,z=(k?h*.45:w*.64)*elapsed
    const A=plus(centre,v,-z),B=plus(centre,v,z)
    line(A,B,dark,1.07,.71*f)
    for(const i of [-1,1]){
      const end=plus(centre,v,z*i)
      const start=plus(end,v,-i*Math.min(z,108*S))
      line(start,end,gold,2.2,f);chip(end,5,dark,f)
    }
    if(f>.24){
      for(let i=-12;i<=12;i++){
        if(Math.abs(i)*scale*.33>z)continue
        const tick=plus(centre,v,i*scale*.33)
        line(tick,plus(tick,normal(v),S*(i%3?5:11)),dark,1,f*.6)
      }
    }
  }
  for(let i=0;i<4;i++){
    const a=edges[i],b=edges[(i+1)%4],t=[.773,1.144,.944,1.293][i]
    const k=release(t,t+.652,s),v=axis(a,b)
    ruler(a,b,k,-1,energy*(1-curve(2.28,3.53,s)*.67),i%2)
    if(k>0){
      const start=plus(a,v,.207*scale)
      const tip=at(start,plus(b,v,-.207*scale),curve(t,t+.404,s))
      line(start,tip,dark,1.46,energy)
      const a0=1-curve(t+.397,t+.676,s)
      line(plus(start,normal(v),-3*S),plus(tip,normal(v),-3*S),gold,2.48,a0*energy)
      chip(tip,5,gold,a0*energy)
    }
    const f=energy*curve(t+.17,t+.351,s)
    if(f>.01){
      const sign=i%2?-1:1,u=normal(v)
      const root=plus(plus(a,v,-9*S),u,-9*S)
      line(root,plus(root,v,18*S),dark,2.5,f)
      line(root,plus(root,u,18*S),dark,2.5,f)
      chip(plus(root,u,sign*2*S),5.7,gold,f)
      if(i%2===0)label(plus(root,u,-14*S),'0'+(i+1)+'  /  '+(i===0?'A':'C'),angle,dark,.78*f,9,i===0?'left':'right')
    }
  }
  const signed=curve(1.262,1.733,s)*energy
  const silhouette=1-curve(2.52,3.378,s)
  for(let i=2;i>=0;i--){
    const opacity=signed*curve(1.237+.112*i,1.511+.112*i,s)*(.92-.236*i)
    outline(paths[i],dark,1.1,opacity)
  }
  const mark=signed*silhouette
  if(mark>.001){
    const guides=plate.guides
    outline(guides[0],blue,.91,mark*.51,[3*S,4*S])
    outline(guides[1],dark,.82,mark*.68)
    outline(guides[2],gold,1.7,mark*.97)
    for(let j=0;j<3;j++){
      const v=1.326-.248*j
      line(P(-1.148,v),P(1.148,v),dark,.8,.52*mark)
    }
    const frequency=s+.96*hold
    const p=P(.84*Math.sin(frequency*5.13),1.325)
    chip(p,4.6,gold,mark)
    const feed=curve(1.395,1.852,s)
    for(let i=0;i<12;i++){
      const x=(i-5.5)*.079
      line(P(x,-1.92),P(x,-2.028),i%4?dark:gold,2,feed*mark)
    }
    line(P(-1.16,-1.116),P(1.16,-1.116),dark,1.1,.81*mark)
  }
  // Measuring arcs are anchored to the same point as the lens centre.
  const appear=curve(.73,1.40,s),r=scale*1.064
  const arcA=(.68*energy)*(1-curve(1.99,2.75,s))
  if(arcA>.006&&appear>0){
    c.save()
    c.translate(...centre);c.rotate(angle);c.scale(.891,1)
    for(let i=0;i<3;i++){
      const radius=r*(1+i*.132),span=tau*appear
      c.beginPath()
      c.arc(0,0,radius,0,span)
      c.strokeStyle=i===1?gold:dark;c.lineWidth=S*(i===1?1.55:.78)
      c.globalAlpha=arcA*(i===1?.95:.61)
      c.setLineDash(i===0?[3*S,4*S]:i===1?[radius*.36,radius*.68]:[]);c.stroke()
    }
    c.setLineDash([])
    for(let i=0;i<96*appear;i++){
      const a=tau*i/96,p=[Math.cos(a),Math.sin(a)]
      line(plus([0,0],p,r*1.17),plus([0,0],p,r*1.17+S*(i%8?3:12)),dark,.95,arcA)
    }
    c.restore()
  }
  cross(centre,11,blue,.79*mark)
  chip(centre,4,dark,mark)
}


// Hold the writing light in one small, feathered atlas. Its edges fall
// away before the mechanical end stops, even against a white sheet.
function beam(){
  const sprite=layer(768,144),g=sprite.getContext('2d')
  const grad=g.createLinearGradient(0,0,0,144)
  ;[[0,'#9ca8ff00'],[.33,'#96b1ff18'],[.47,'#76baff99'],[.519,'#fff'],[.55,'#fff099bb'],[.7,'#fff6cd30'],[1,'#ffe69400']].forEach(([k,v])=>grad.addColorStop(k,v))
  g.fillStyle=grad;g.fillRect(0,0,768,144)
  const falloff=g.createLinearGradient(0,0,768,0)
  ;[[0,0],[.05,.21],[.16,.93],[.24,1],[.76,1],[.84,.93],[.95,.21],[1,0]].forEach(([a,b])=>falloff.addColorStop(a,'rgba(0,0,0,'+b+')'))
  g.globalCompositeOperation='destination-in'
  g.fillStyle=falloff;g.fillRect(0,0,768,144)
  return sprite
}
function atlas(src,x,y,W,H){
  // Sample the live badge only once. Intermediate rasters are masks and ink,
  // not an alternate illustration: the final glass is the real WebGL scene.
  const cols=Math.max(72,Math.min(145,Math.ceil(W/S/2.83)))
  const rows=Math.round(cols*H/W),step=W/cols
  const v=layer(cols,rows)
  const l=v.getContext('2d',{willReadFrequently:true})
  l.imageSmoothingQuality='high'
  l.drawImage(src,x*src.width/w,y*src.height/h,W*src.width/w,H*src.height/h,0,0,cols,rows)
  const pixels=l.getImageData(0,0,cols,rows).data
  const tex=layer(W*d,H*d)
  const g=tex.getContext('2d')
  g.scale(d,d)
  const base=layer(W*d,H*d)
  const full=base.getContext('2d')
  full.drawImage(src,x*src.width/w,y*src.height/h,W*src.width/w,H*src.height/h,0,0,base.width,base.height)
  let vectors=[]
  for(let i=0;i<cols;i++){
    const seeded=rnd(i*4.277)
    let upper=rows,lower=0,highContrast=0
    for(let j=0;j<rows;j++){
      const idx=i+j*cols
      const red=pixels[idx*4],green=pixels[idx*4+1],b=pixels[idx*4+2]
      const luma=(red*.23+green*.67+b*.1)/255
      const power=sat((.89-luma)*1.78)
      if(!power)continue
      upper=Math.min(upper,j);lower=Math.max(lower,j)
      highContrast=Math.max(highContrast,power)
      const random=rnd(79*idx+2)
      const size=(.18+power*.78)*step
      g.fillStyle=red>180&&b<130?gold:(b-red>63?blue:dark)
      g.globalAlpha=Math.min(.96,.47+power*.56+random*.13)
      if((i%9===3||i%11===4)&&random>.79){
        g.fillRect(i*step+.1,j*step,Math.min(size,1.45*S),step*(1+random*5))
      }else g.fillRect(i*step+(step-size)/2,j*step+(step-size)/2,size,size)
    }
    if(upper>=lower)continue
    const a=rnd(i*113.85+8),b=rnd(i+27)
    vectors.push({x:x+i*step,y:y+upper*step,b:y+lower*step,seed:seeded,ink:i%13===0?gold:i%10===0?blue:dark,
      d:(.5+1.85*a)*S,offset:b*.59,k:highContrast,from:i%5===1||i%5===4?-1:1})
  }
  return {x,y,W,H,base,tex,vectors,step,bloom:beam()}
}
export function setExposure(src,matrices,width,height,a){
  if(!init())return
  const projections=matrices.map(projector),P=projections[0]
  const edges=corners(P,1.322,1.992)
  const paths=projections.map(p=>panel(p,1.32,1.99,.239))
  const mask=new Path2D()
  const hull=[]
  for(const p of projections){
    for(const z of [-.082,.083]){
      mask.addPath(panel(p,1.34,2.01,.236,z))
      hull.push(...corners(p,1.34,2.01,z))
    }
  }
  const centre=P(0,.17,.121),scale=len(edges[1],edges[2])/4
  const x=Math.max(0,Math.floor(Math.min(...hull.map(t=>t[0]))-12*S))
  const y=Math.max(0,Math.floor(Math.min(...hull.map(t=>t[1]))-12*S))
  const W=Math.max(1,Math.min(w-x,Math.ceil(Math.max(...hull.map(t=>t[0]))-x+12*S)))
  const H=Math.max(1,Math.min(h-y,Math.ceil(Math.max(...hull.map(t=>t[1]))-y+12*S)))
  const guides=[panel(P,1.29,1.952,.224),panel(P,1.206,1.87,.186),panel(P,1.278,1.943,.217)]
  // A late count only changes the live glass label. Retain the sampled
  // point raster of the same physical plate: no second GPU readback.
  const reusable=a&&plate?.account===a.kind&&plate.data&&plate.data.x===x&&plate.data.y===y&&
    plate.data.W===W&&plate.data.H===H&&plate.data.base.width===Math.round(W*d)
  const data=reusable?plate.data:a?atlas(src,x,y,W,H):null
  plate={P,edges,paths,centre,scale,guides,mask,data,account:a?.kind}
}
function signals(q){
  const {P,scale,data}=plate
  const {seconds:s}=q
  const show=curve(1.45,2.117,s)*(1-curve(3.872,4.642,s))
  if(show<.001||!data)return
  // A projected baseline, index bands and measured return paths. They
  // begin at the body and split only along the two registered directions.
  const tick=Math.floor(s*18)
  const angle=Math.atan2(P(1,0)[1]-P(0,0)[1],P(1,0)[0]-P(0,0)[0])
  for(const side of [-1,1]){
    const v=side>0?1:0
    const row=P(1.322*side,side*.645)
    const u=axis(P(-1.322*side,side*.645),row)
    const z=normal(u)
    const r=Math.min(w*.228,scale*3.08)
    const t=release(1.51+.112*v,2.478,s)
    const root=plus(row,u,S*24)
    const tip=plus(root,u,t*r)
    line(row,tip,dark,.98,show*.7)
    chip(row,6,dark,show)
    cross(tip,8,dark,show)
    line(plus(tip,z,8*S),plus(tip,z,-8*S),gold,2,show)
    const g=curve(1.763+v*.15,2.559,s)*(1-curve(3.412,4.024,s))
    if(g>.001){
      c.save();c.translate(...root);c.rotate(angle)
      for(let j=0;j<42;j++){
        const n=j+77*v
        const delay=rnd(n+16)
        const power=curve(delay*.68,delay*.68+.28,g)
        const a=rnd(n+58)
        const height=(5+50*a*a)*S*power
        if(height<.5)continue
        const x=side*(8+j*3.3)*S
        line([x,0],[x,-side*height],j%13===0?gold:dark,(j%7===0?2.63:.81),show*.87)
        if(j%6===2)chip([x,-side*(height+S*4)],2,dark,show)
      }
      for(let j=0;j<7;j++){
        const power=curve(.13*j,.13*j+.19,g)
        if(power<.01)continue
        const x=side*23*S,y=side*(12+j*8)*S
        const stop=side*(26+133*rnd(33+j*19+v))*S*power
        line([x,y],[x+stop,y],gray,.56,show*.86)
        for(let k=0;k<4;k++){
          const f=rnd(tick*4.482+j*6+k)
          const p=[x+stop*f,y]
          line(p,[p[0]+(7+10*f)*S*side,y],(k===j||j===5)?gold:dark,3.6,show*(.43+.44*f))
        }
      }
      const str=v?'16   32   64   128':'0001    0011    0111'
      label([8*S*side,84*S*side],str,0,dark,g*.89,9,side===1?'left':'right')
      c.restore()
    }
  }
}
function strands(s){
  const {data}=plate
  if(!data||s<1.848||s>3.934)return
  const t=curve(1.808,2.63,s)
  const {vectors,x,y,W,H,tex}=data
  // The particles condense in vertical strips of unequal length. Every
  // column ends at its own sampled first/last ink on the physical card.
  for(const v of vectors){
    const wake=curve(1.804+v.offset,2.26+v.offset,s)
    const settle=curve(2.15+.77*v.offset,2.936+.81*v.offset,s)
    const off=curve(2.58+v.offset*1.49,2.93+v.offset*1.37,s)
    if(!wake||off===1)continue
    const start=v.from===1?v.y:v.b
    const y0=start-v.from*(1-wake)*(102+v.seed*271)*S
    const span=v.from*(1-settle)*(62+v.seed*381)*S
    const ink=v.ink
    const a=(1-off)*wake*(.39+.61*v.k)
    line([v.x,y0],[v.x,y0-span],ink,v.d/S,a*.74)
    if(v.seed>.83)line([v.x+S*1.5,y0],[v.x+S*1.5,y0-span*.66],gold,1.1,a)
    chip([v.x,y0],v.seed>.745?4.3:2.2,ink,a)
    if(Math.abs(span)>7){
      const y1=y0-span*(.221+frac(v.seed+s*.96)*.572)
      line([v.x,y1],[v.x,y1-v.from*11*S],ink,3.15,a)
      if(v.seed>.68)chip([v.x,y0-span-7*S*v.from],2.8,dark,a)
    }
  }
  // The accumulated character raster is locked to the live exposure.
  c.save()
  const shutter=new Path2D()
  const n=58
  for(let j=0;j<n;j++){
    const k=rnd(17+j*.13)
    const t=curve(1.99+k*.45,2.837+.29*k,s)
    const a=H*t,r=x+j*W/n
    shutter.rect(r,j%4===1||j%4===0?y:y+H-a,W/n+.7,a)
  }
  c.clip(shutter)
  c.globalAlpha=1-curve(3.15,3.852,s)
  c.drawImage(tex,x,y,W,H)
  c.restore()
  if(t<.92&&t>.13){
    for(let j=0;j<17;j++){
      const u=rnd(39*j),z=frac(rnd(j)+.98*s)
      chip([x+W*u,y+z*H],2+5*rnd(99+j),j%4?gold:dark,t)
    }
  }
}


function expose(s){
  const {P,mask,data,scale}=plate
  if(!data||s<2.57)return
  const {x,y,W,H,base:full,tex}=data
  const step=Math.floor(s*29)
  const print=curve(2.583,3.977,s)
  const level=-2.27+print*4.8
  // Actual glass is revealed through windows in the drawing surface.
  // The complementary mask stays as data between registration pulses.
  const unstable=curve(2.707,3.121,s)*(1-curve(3.29,4.478,s))
  const a=P(-2.85,level),b=P(2.85,level),u=axis(a,b),v=normal(u)
  if(s<4.88){
    c.save();c.clip(mask)
    const reveal=new Path2D()
    if(print<.999){
      reveal.moveTo(...a);reveal.lineTo(...b);reveal.lineTo(...plus(b,v,H*2))
      reveal.lineTo(...plus(a,v,H*2));reveal.closePath()
      c.clip(reveal)
    }
    c.clearRect(x,y,W,H)
    if(unstable>.003){
      for(let i=0;i<34;i++){
        const k=i*621+step,m=rnd(k+56)
        if(m>unstable*.53)continue
        const dy=Math.floor(rnd(k+2)*H)
        const height=Math.min(H-dy,(1+17*Math.pow(rnd(k+1),3))*S)
        const drift=Math.round((rnd(k+5)-.5)*unstable*78*S)
        c.globalAlpha=.8
        c.drawImage(tex,0,dy*d,tex.width,height*d,x+drift,y+dy,W,height)
        if(m<.086){
          c.globalAlpha=.56
          c.fillStyle=m<.028?gold:'#e4eafa'
          c.fillRect(x,y+dy,W,height)
        }
      }
    }
    c.restore()
  }
  if(print>.001&&s<3.864){
    const envelope=curve(2.579,2.889,s)*(1-curve(3.517,3.864,s))
    const direction=Math.atan2(u[1],u[0])
    const mid=P(0,level)
    const reach=scale*1.78
    c.save()
    c.translate(...mid);c.rotate(direction)
    c.globalAlpha=.91*envelope
    c.drawImage(data.bloom,-reach,-63*S,2*reach,121*S)
    const head=lerp(-reach,reach,curve(2.682,3.748,s))
    const shine=c.createRadialGradient(head,0,0,head,0,43*S)
    shine.addColorStop(0,'#fff');shine.addColorStop(.18,'#fffdf4de');shine.addColorStop(1,'#fff0')
    c.fillStyle=shine;c.fillRect(head-44*S,-44*S,88*S,88*S)
    const tail=reach+42*S
    line([-tail,0],[tail,0],dark,.87,envelope)
    line([-reach,-2.2*S],[reach,-2.2*S],blue,.95,envelope)
    line([-reach,1.6*S],[reach,1.6*S],gold,2.3,envelope)
    line([-reach,0],[reach,0],white,2.79,envelope)
    for(const i of [-1,1]){
      const r=tail*i
      line([r,-9*S],[r,9*S],dark,2.67,envelope)
      line([r-12*S,0],[r+12*S,0],dark,1,envelope)
      chip([r,0],5,gold,envelope)
      line([r,-9*S],[r-3*S*i,-14*S],blue,.8,envelope)
    }
    for(let j=0;j<75;j++){
      const r=reach*(-.94+1.88*rnd(j*7.63))
      const e=frac(.64*j+3.1*s)
      const dy=-e*18*S
      line([r,dy],[r,dy-5*S*rnd(j*44)],j%4===0?gold:dark,.81,(1-e)*envelope)
    }
    c.restore()
  }
  if(s>4.57)return
  // Short, progressively quieter reprints. Their displacement happens in
  // local strips of ink, never in the glass silhouette or the viewport.
  let pulse=0,pass=0
  for(const [t,power,width] of [[2.731,1,.099],[2.904,.96,.061],[3.096,.91,.105],
      [3.348,.76,.087],[3.652,.57,.084],[4.039,.36,.071],[4.504,.16,.047]]){
    if(s>=t&&s<t+width){
      pulse=power*(1-curve(t+width*.43,t+width,s));break
    }
    pass++
  }
  if(pulse>.007){
    // Briefly return part of the resolved image to its earlier dot screen.
    // Every exposure settles back into the same registered pixels.
    c.save();c.clip(mask)
    for(let i=0;i<3;i++){
      const dy=(.145+.266*i+.168*rnd(29*pass+7*i))*H
      const r=(.018+(i===1?.134:.019)*pulse)*H
      c.globalAlpha=pulse*(i===1?.78:.92)
      c.fillStyle=i===1?'#f1f6fa':i===0?gold:dark
      c.fillRect(x,y+dy,W,r)
      c.globalAlpha=pulse
      c.drawImage(tex,0,dy*d,tex.width,r*d,x+(i===0?-7:4)*S*pulse,y+dy,W,r)
      if(i===1)line([x,y+dy],[x+W,y+dy],gold,2.15,pulse)
    }
    c.restore()
  }
  if(pulse>.007)for(let i=0;i<19;i++){
    const k=step*23+i
    const sourceY=rnd(k+1)*H
    const r=Math.min(H-sourceY,(1+Math.pow(rnd(k+2),4)*21)*S)
    const shift=(rnd(k+3)-.5)*S*181*pulse
    const left=Math.floor(W*rnd(k+4)*.45)
    const L=Math.min(W-left,Math.max(10,W*(.34+.52*rnd(k+9))))
    c.globalAlpha=.95*pulse
    c.drawImage(i%3===1?tex:full,left*d,sourceY*d,L*d,r*d,x+left+shift,y+sourceY,L,r)
    if(i%4===0){
      line([x+shift,y+sourceY],[x+shift+L*.43,y+sourceY],i%8?gold:blue,.98,pulse)
    }
  }
}
function accent(s){
  const {paths,edges}=plate
  if(s<3.58||s>4.84)return
  const z=curve(3.59,4.468,s),glide=curve(3.62,4.227,s)*(1-curve(4.22,4.814,s))
  outline(paths[0],white,1.62,glide*.76)
  // One narrow crown of light traces the last edge. Then everything rests.
  for(const i of [1,3]){
    const a=edges[i],b=edges[(i+1)%4],t=at(a,b,z)
    const u=axis(a,b),v=normal(u)
    line(plus(t,u,-29*S),plus(t,u,21*S),white,3,glide)
    const p=plus(t,v,S*2.4)
    line(plus(p,u,-33*S),plus(p,u,13*S),blue,1.27,glide)
    chip(t,4.3,gold,glide)
  }
}
function syncPulse(q){
  const {seconds:s}=q
  if(s<4.61||s>=cut)return
  const {P,centre,scale}=plate
  const x=axis(P(-1,0),P(1,0))
  const y=normal(x)
  const ready=curve(4.625,4.805,s)
  const blast=curve(5.167,5.243,s)
  for(const side of [-1,1]){
    const pin=plus(centre,x,side*1.71*scale)
    const end=plus(pin,x,side*(19*S+blast*w*.64))
    line(pin,end,blast>.56?gold:dark,1.42+2*blast,ready)
    chip(pin,5.27+4*blast,gold,ready)
    if(blast){
      for(let i=0;i<10;i++){
        const p=plus(pin,y,(rnd(i*11)-.5)*26*S)
        const length=side*w*blast*(.11+.44*rnd(i))
        line(p,plus(p,x,length),i%3===0?gold:dark,i%3?.88:1.93,.78)
      }
    }
  }
}
export function developPlate(q,hold=0){
  if(!plate||!field)return
  if(!active){
    endRails()
    active=true
  }
  const s=q.seconds
  if(s>=cut)return
  paper(1-q.settled)
  if(s<1.02)gather(s)
  compass(s,hold)
  signals(q)
  strands(s)
  expose(s)
  accent(s)
  syncPulse(q)
}
export function closePlate(){
  endRails()
  if(!field)return
  plate=base=null
  active=false
  field.width=field.height=1
}
