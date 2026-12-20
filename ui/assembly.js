import {crystal,spectral} from './prism.js'
import {lightbox} from './lightbox.js'
import {scanner} from './beam.js'
import {drawing,facets} from './draft.js'
import {sat,curve,release,lerp} from './sequence.js'
import * as T from './engine.js'

// The same field drives the glass fragments and the cut through the actual pass.
// All distances are in the local coordinates of the plate, independent of camera.
const field=`
uniform float uWrite;
uniform float uLock;
uniform float uDepth;
uniform float uPressure;
float cellHash(vec2 cell){
  vec3 v=fract(vec3(cell.xyx)*vec3(.1031,.11369,.13787));
  v+=dot(v,v.yzx+19.19);
  return fract((v.x+v.y)*v.z);
}
float rowTime(vec2 p){
  vec2 cell=floor(p*24.);
  return (cell.y+48.5)/96.+(cell.x+.5)*.00271+
    (cellHash(cell)-.5)*.003+(cellHash(floor(cell*.25))-.5)*.006;
}
`
const rad=Math.PI/180
function settle(a,b,t){
  const v=sat((t-a)/(b-a))
  return (1-v)**3*(1+3*v)
}

function writer(card,write,lock,level,exclude=null,face=null,back=null){
  const depth={value:level},pressure={value:1}
  const inverse={value:card.matrixWorld.clone()}
  const variants=new Map(),originals=new Map()
  function coat(m){
    if(variants.has(m))return variants.get(m)
    const c=m.clone()
    // Keep live colours (notably the provider's running indicator) linked.
    c.color=m.color
    const coated=m===face||m===back
    c.onBeforeCompile=s=>{
      if(c.isMeshPhysicalMaterial)spectral(s,c.userData.role)
      if(coated)s.fragmentShader='#define ENAMEL 1\n'+s.fragmentShader
      s.uniforms.uPlate=inverse;s.uniforms.uDepth=depth;s.uniforms.uPressure=pressure;s.uniforms.uWrite=write;s.uniforms.uLock=lock
      s.vertexShader='varying vec2 vPlate;\nuniform mat4 uPlate;\n'+s.vertexShader.replace('#include <project_vertex>',`
        vPlate=(uPlate*modelMatrix*vec4(transformed,1.)).xy;
        #include <project_vertex>
      `)
      s.fragmentShader=field+'varying vec2 vPlate;\n'+s.fragmentShader
        .replace('#include <clipping_planes_fragment>',`
          #include <clipping_planes_fragment>
          float written=uWrite-rowTime(vPlate);
          if(written<0.)discard;
        `)
        .replace('#include <opaque_fragment>',`
          vec3 cleanInk=outgoingLight;
          #ifdef ENAMEL
            vec2 point=vPlate;
            float innerRuler=min(1.178-abs(point.x),1.826-abs(point.y));
            float hair=1.-smoothstep(.001,.005,abs(innerRuler));
            float stamp=step(.77,fract(point.y*22.))*step(1.195,point.x)*step(point.x,1.232);
            float dots=1.-smoothstep(.025,.11,length(fract(point*28.)-.5));
            outgoingLight=outgoingLight*(1.-.14*dots-.28*hair)+.33*stamp;
          #endif
          float hot=1.-smoothstep(.0006,.0052,written);
          outgoingLight=mix(outgoingLight,vec3(1.,.94,.71),hot*.86);
          float recess=clamp(uDepth,0.,1.)*(1.-smoothstep(-1.8,2.6,uLock));
          outgoingLight*=1.-recess*(.36-.22*smoothstep(-1.2,1.14,vPlate.x));
          float sweep=abs(dot(vPlate,vec2(.77,.34))-uLock);
          outgoingLight+=vec3(.18,.207,.264)*(exp(-sweep*5.)+.34*exp(-sweep*45.));
          outgoingLight=mix(cleanInk,outgoingLight,uPressure);
          #include <opaque_fragment>
        `)
    }
    c.customProgramCacheKey=()=>(coated?'relay-finish-2':'relay-print-1')+(c.userData.role==='codex'?'claude':c.userData.role||'')
    variants.set(m,c)
    return c
  }
  return {
    update(force){
      pressure.value=force
      inverse.value.copy(card.matrixWorld).invert()
      card.traverse(o=>{
        if(o.isMesh&&o.parent!==exclude&&!originals.has(o)){
          originals.set(o,o.material);o.material=coat(o.material)
        }
      })
    },
    restore(){for(const [o,m] of originals)o.material=m;originals.clear()}
  }
}


// Typeset the unexposed face in local card coordinates. Resolve columns
// into glyphs, long pixels and finally a thin, continuous line of ink.
function address(plane,texture,write){
  const page=texture(1024,80,c=>{
    c.fillStyle='#fff';c.font='bold 57px Mono,Consolas,monospace'
    c.textAlign='center';c.textBaseline='middle'
    Array.from('01+/01.:=27#01[]').forEach((g,i)=>c.fillText(g,32+i*64,41))
  })
  // Optical pickup. The negative is cut from the same vector paths as the
  // glass. Project it onto the die as the last solid facets become pilots.
  const proof=texture(512,512,c=>{
    c.translate(256,256);c.scale(205,-205)
    facets.forEach((path,i)=>{
      c.beginPath()
      path.forEach(([x,y],j)=>j?c.lineTo(x,y):c.moveTo(x,y))
      c.closePath();c.fillStyle=i===2?'#f00':'#00f';c.fill()
    })
  })
  const mat=new T.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{uWrite:write,letters:{value:page},plate:{value:proof},scan:{value:0},exposure:{value:0}},
    vertexShader:`
      varying vec2 xy;
      void main(){
        xy=position.xy;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:field+`
      uniform sampler2D letters;
      uniform float exposure,scan;
      uniform sampler2D plate;
      varying vec2 xy;
      vec4 latent(vec2 p){
        // A downward sweep through the re-projected logo. The column heads
        // fall into the exact same diagonal as the feed, independent of fps.
        float feed=p.y+.26*p.x;
        float lane=floor(p.x*32.);
        float line=floor(p.x*116.);
        float row=floor(p.y*15.);
        float a=cellHash(vec2(lane,22.));
        float b=cellHash(vec2(line,3.));
        float n=cellHash(vec2(row,2.));
        float drop=smoothstep(1.852,2.332,scan);
        float y=feed+drop*5.16-2.61;
        float mask=smoothstep(-.41,.13,y+2.43+.86*a);
        float trail=1.-smoothstep(1.08,1.25,y-a*.7);
        float strike=1.-smoothstep(.013,.058,abs(y-.152*b));
        float time=smoothstep(1.79,1.999,scan)*(1.-smoothstep(2.235,2.458,scan));
        float offset=(n-.51)*step(.67,n)*.91*(1.-smoothstep(2.08,2.21,scan));
        vec2 at=p-vec2(offset,.184-drop*.69);
        float stretch=smoothstep(1.874,2.216,scan)*smoothstep(.37,.96,a+b*.352);
        at.y=mix(at.y,(a-.39)*1.48,stretch);
        vec2 uv=at/2.495+.5;
        vec4 mark=texture2D(plate,clamp(uv,.001,.999));
        float ink=mark.a;
        vec2 grid=vec2(p.x*22.,p.y*19.);
        vec2 cell=fract(grid);
        float tile=cellHash(floor(grid/vec2(4.,3.)));
        float key=mod(floor(grid.x)+row+floor(25.*scan),16.);
        float type=texture2D(letters,vec2((key+cell.x)/16.,cell.y)).a;
        float ridge=1.-smoothstep(.245,.487,length(fract(p*51.)-.5));
        float bank=step(.821,tile);
        float ribbon=smoothstep(.55,.98,b)*smoothstep(-1.56,-.12,y)*trail;
        float head=(1.-smoothstep(.002,.012,abs(y)))*.87+strike*step(.89,b);
        vec3 dark=vec3(.006,.014,.037),paper=vec3(.923,.965,1.);
        vec3 blue=vec3(.025,.086,.811),gold=vec3(1.,.754,.004);
        vec3 pos=mix(mix(dark,blue,step(.96,a)),gold,mark.r);
        vec3 pigment=mix(pos,paper,max(bank*type,step(.879,n)*ridge));
        float engraved=mix(.44*ridge+.41*type,.88+.12*type,bank);
        float etch=mix(.18*type+.39*ridge,engraved,step(.69,tile));
        float alpha=max(etch*step(.112,a),ink*(.52+.48*max(ridge,bank)));
        alpha=max(alpha,ribbon*.87);
        pigment=mix(pigment,gold,max(head,step(.983,tile)));
        return vec4(pigment,time*mask*max(trail*alpha,head));
      }
      void main(){
        vec2 p=xy;
        float g=p.y+.26*p.x-4.*(uWrite-.5);
        float trim=max(abs(p.x)-1.287,abs(p.y)-1.954);
        trim=max(trim,max(abs(p.x+p.y)-3.02,abs(p.x-p.y)-3.18)*.707);
        if(trim>.006||g<-.036)discard;
        vec4 proof=vec4(0.);
        if(scan<2.458)proof=latent(p);
        if(g>2.43&&proof.a<.008)discard;
        vec2 grid=p*vec2(14.8,12.75);
        vec2 id=floor(grid),a=fract(grid);
        vec2 group=floor(id/vec2(5.,3.));
        float block=cellHash(group);
        float lane=cellHash(vec2(floor(id.x*.3333),-9.));
        float seed=cellHash(id);
        float end=.64+lane*.86+.68*block;
        float front=1.-smoothstep(end-.24,end,g);
        float on=smoothstep(.032,.21,g)*front;
        float phase=floor(24.*uWrite);
        float rank=cellHash(vec2(id.x,phase));
        float val=mod(floor(16.*seed)+phase,16.);
        if(block<.23)val=mod(id.y+id.x+floor(phase*.28),2.);
        if(block>.88)val=mod(floor(block*437.),16.);
        vec2 uv=vec2((val+a.x)/16.,a.y);
        float ink=texture2D(letters,uv).a;
        float solid=step(.872,block)*step(.17,lane);
        float leader=step(1.-smoothstep(end-.58,end,g),.14);
        float visible=step(.133,lane)*step(.24,block+seed*.37);
        vec3 paper=vec3(.944,.975,1.);
        vec3 black=vec3(.008,.016,.036);
        vec3 yellow=vec3(1.,.692,.002);
        vec3 base=mix(black,vec3(.057,.121,.425),step(.93,lane));
        vec3 pos=mix(base,mix(black,yellow,step(.982,block)),solid);
        vec3 glyph=mix(pos,mix(paper,black,step(.982,block)),ink*solid);
        float density=on*visible*mix(ink*(.53+.47*seed),.91,solid)*(.94-.18*leader);
        float strip=floor(p.x*47.);
        float band=cellHash(vec2(strip,-2.));
        float l=.014+(.13+.87*band*band)*(.36+.64*lane);
        float nib=(1.-smoothstep(l-.006,l,g))*step(.54,rank+band*.515);
        float hair=smoothstep(.18,.88,fract(p.x*47.));
        vec3 coat=mix(mix(black,paper,hair),yellow,step(.964,band));
        float type=smoothstep(.094,.66,g);
        float opacity=max(density,nib*(.88-.54*type))*exposure;
        float cover=opacity+proof.a*(1.-opacity);
        if(cover<.008)discard;
        gl_FragColor=vec4(mix(proof.rgb,mix(glyph,coat,nib),opacity/cover),cover);
        #include <colorspace_fragment>
      }
    `
  })
  const mesh=new T.Mesh(new T.PlaneGeometry(2.64,4.),mat)
  mesh.renderOrder=17
  mesh.userData.lensSurface=true
  plane.add(mesh)
  return mesh
}

// Silk screen under the cover. It folds into the space between the chassis
// and the face plate when the last bank of contacts has seated.
function electronics(front,graphic,texture,panel){
  const board=new T.Group()
  front.add(board)
  const pcb=crystal(0x93bbe5,.22,.45,.74)
  const gold=crystal(0xffc213,.2,.19,.86)
  const graphite=crystal(0x1f3c58,.22,.21,.86)
  const alloy=crystal(0xb8d8fe,.15,.46,.76)
  panel(board,pcb,2.53,3.82,.032,.22,-.042,.006)
  graphic(board,2.36,3.59,0,0,0,texture(1024,1584,traces),true)
  function component(geom,material,x,y,z){
    const m=new T.Mesh(geom,material);m.position.set(x,y,z);board.add(m);return m
  }
  const housing=new T.RoundedBoxGeometry(.197,.351,.048,1,.012)
  const pad=new T.BoxGeometry(.194,.055,.028)
  const stud=new T.CylinderGeometry(.035,.035,.087,12)
  const ring=new T.TorusGeometry(.055,.008,6,24)
  for(const k of [-1,1]){
    for(const j of [-1,1]){
      component(stud,alloy,k*1.099,j*1.695,.039).rotation.x=Math.PI*.5
      component(ring,gold,k*1.099,j*1.695,.016)
      component(housing,graphite,k*.901,j*.683,.03)
      for(let i=-1;i<=1;i+=2)
        component(pad,alloy,k*.901,j*.683+.164*i,.035)
    }
    for(let j=0;j<6;j++)component(pad,j===1||j===2?gold:pcb,k*.911,1.149-.446*j,.024)
  }
  return board
}


function traces(c,w,h){
  c.fillStyle='#d8ecfc17';c.fillRect(0,0,w,h)
  function route(points,color,width){
    c.beginPath()
    for(const [x,y] of points)c.lineTo(x,y)
    c.lineWidth=width;c.strokeStyle=color;c.stroke()
  }
  for(let side=0;side<2;side++){
    c.save()
    if(side){c.translate(w,0);c.scale(-1,1)}
    for(let i=0;i<24;i++){
      const x=58+i*12,y=275+i*10,k=235+(i%6)*19
      const ink=i%5===0?'#dfba49':i%3?'#728193':'#424b58'
      route([[x+15,56],[x+15,y-82],[x,y-67],[x,y],[k,y+k-x],[k,800+i*6],
        [x,800+i*6+k-x],[x,1372-i*3],[x+141,1513-i*3],[x+141,h]],ink,i%5===0?4:2)
      c.fillStyle='#d2d9de';c.fillRect(x+11,49,10,14)
      c.fillStyle='#ebc86c';c.fillRect(x+137,h-57,8,56)
    }
    for(let i=0;i<14;i++){
      c.fillStyle=i%4===0?'#e5e7eb':'#515b63'
      c.fillRect(80,681+i*21,68,13)
      c.fillRect(185+i*21,355,9,58)
    }
    c.restore()
  }
  // The aperture remains clear for the matching account glyph. The register
  // marks sit on the conductor layer, not on top of the foil label.
  c.clearRect(0,1285,w,300)
  c.clearRect(0,0,w,192)
  c.clearRect(317,533,390,390)
  c.save()
  c.translate(512,728)
  for(const side of [-1,1]){
    c.save();c.scale(side,side)
    route([[-195,131],[-195,-168],[-168,-195],[161,-195]],'#445778d9',4)
    route([[-183,150],[-183,-157],[-157,-183],[108,-183]],'#d8eeff',6)
    route([[-194,-190],[-194,-209],[-139,-209]],'#dca818',7)
    for(let i=0;i<10;i++){
      c.fillStyle=i===1?'#e6b716':'#40516a'
      c.fillRect(-120+27*i,-216,6,18)
    }
    c.restore()
  }
  for(let i=0;i<60;i++){
    c.rotate(Math.PI/30)
    c.fillStyle=i%5?'#3650678e':'#d5a900'
    c.fillRect(-1,143,i%5?2:4,i%5?6:14)
  }
  for(const k of [0,1]){
    c.fillStyle=k?'#775919':'#243850'
    c.fillRect(-30,-1,60,2);c.rotate(Math.PI/2)
  }
  c.restore()
}
// A calibrated line drawing floats at the depth of the actual cut edge.
// The extended lines and type share the perspective of the glass frame.
function guides(c,w,h){
  c.translate(w/2,h/2);c.scale(320,-320)
  const ink='#303a4a',gold='#ffda00'
  const path=(p,color,l)=>{
    c.beginPath()
    for(const [x,y] of p)c.lineTo(x,y)
    c.strokeStyle=color;c.lineWidth=l;c.stroke()
  }
  const corners=[[-1.32,-1.75],[-1.32,1.93],[-1.26,1.99],[1.08,1.99],
                 [1.32,1.75],[1.32,-1.93],[1.26,-1.99],[-1.08,-1.99]]
  path(corners.concat([corners[0]]),'#ffffff',.015)
  path(corners.concat([corners[0]]),'#303647a6',.004)
  for(const x of [-1.32,1.32]){
    path([[x,-3.73],[x,3.73]],'#30364760',.0035)
    for(const y of [-1.99,1.99]){
      path([[-4.5,y],[4.5,y]],'#30364748',.003)
      path([[x-.058,y],[x+.058,y]],ink,.009)
      path([[x,y-.058],[x,y+.058]],ink,.009)
      c.fillStyle=ink;c.fillRect(x*1.09-.014,y*1.08-.014,.028,.028)
    }
  }
  for(let i=-48;i<=48;i++){
    const y=i/24
    const size=i%12===0?.089:i%3===0?.048:.022
    path([[1.39,y],[1.39+size,y]],ink,.005)
    if(i%3===0)path([[-1.39,y],[-1.39-size,y]],'#30364779',.004)
    if(i%6===0){
      for(let j=-5;j<=5;j++){
        c.fillStyle='#1d223257';c.fillRect(j*.25-.005,y-.005,.01,.01)
      }
    }
  }
  c.scale(1,-1)
  c.font='bold .052px monospace'
  c.fillStyle=ink;c.fillText('RLY  /  01',-1.265,-2.058)
  c.fillText('02    04    08    10',-1.3,2.198)
  c.fillStyle=gold;c.fillRect(.919,-2.154,.39,.112)
  c.fillStyle=ink;c.fillText('FRONT   +Z',.962,-2.08)
  for(let i=0;i<24;i++){
    const x=-1.12+i*.095
    c.fillStyle=i%7===0?gold:ink
    c.fillRect(x,2.052,.009+(i*i%5)*.004,.043)
  }
}
function studio(c,w,h){
  const light=c.createLinearGradient(0,h*.7,w,h*.22)
  for(const [s,ink] of [[0,'#a5b1bf'],[.16,'#c5ccd4'],[.43,'#e1e5eb'],[.78,'#f2f4f6'],[1,'#d5dbe2']])light.addColorStop(s,ink)
  c.fillStyle=light;c.fillRect(0,0,w,h)
  const layer=c.getImageData(0,0,w,h),pixels=layer.data
  let n=4343
  for(let i=0;i<pixels.length;i+=4){
    n=Math.imul(n,1664525)+1013904223|0
    const shade=(n>>>29)-3
    pixels[i]+=shade;pixels[i+1]+=shade;pixels[i+2]+=shade
  }
  c.putImageData(layer,0,0)
  c.save();c.rotate(.43)
  for(let j=1;j<10;j++){
    c.fillStyle=j%3?'#ffffff36':'#5c6d830c'
    c.fillRect(j*133,-h,j%3?1:24,h*3)
  }
  c.restore()
  c.fillStyle='#333f551f'
  for(let y=11;y<h;y+=68)for(let x=4;x<w;x+=68){
    c.fillRect(x-2,y,5,1);c.fillRect(x,y-2,1,5)
  }
}
function callouts(g){
  const elements=[]
  const line=(x,y,z,a,b,d,color=0x283141)=>{
    const o=new T.Mesh(new T.BoxGeometry(a,b,d),new T.MeshBasicMaterial({color,transparent:true,depthWrite:false}))
    o.position.set(x,y,z);g.add(o);elements.push(o)
  }
  for(const [x,y] of [[-1.17,-1.71],[1.19,1.78],[-1.21,1.78],[1.18,-1.79]]){
    line(x,y,-.22,.006,.006,4.59)
    for(const z of [1.97,-2.51]){
      line(x,y,z,.105,.01,.01);line(x,y,z,.01,.105,.01)
      line(x,y,z,.036,.034,.047,0xffd600)
    }
  }
  for(const o of elements)o.material.opacity=0
  return elements
}


export function assembly({hero,scene,wall,floor,shadow,camera,neutral,texture,graphic,panel,fittings}){

  const {holder,cards,parts}=hero
  const [front,sessions,memory]=cards
  const tools=new T.Group()
  holder.add(tools)
  const plate=electronics(front,graphic,texture,panel)
  const plateOpacity=new Map(plate.children.map(m=>[m.material,m.material.opacity]))
  const shade=new T.Mesh(parts.glyph.children[0]?.geometry,new T.MeshBasicMaterial({color:0x04070b,transparent:true,depthWrite:false}))
  shade.scale.set(.997,.997,.003)
  front.add(shade)
  const lock={value:-8},write=cards.map(()=>({value:0}))
  const pens=cards.map((g,i)=>writer(g,write[i],lock,i,parts.glyph,parts.cover[0].material,parts.base.material))
  const glyphWrite={value:0},etch=writer(parts.glyph,glyphWrite,lock,0)
  const rays=scanner(tools)
  const draft=drawing(tools,texture,graphic)
  const code=address(tools,texture,write[0])
  const frameMap=texture(2880,2400,guides)
  const frames=cards.map(()=>graphic(tools,9,7.5,0,0,.01,frameMap))
  const paths=callouts(tools)
  const bg=texture(1280,800,studio,true)
  const light=lightbox(scene,bg,texture)
  const origin=new T.Vector3(),offset=new T.Vector3()
  const rest=new Map()
  for(const obj of [...parts.cover,...parts.pins,...parts.rails,parts.glyph,parts.base,parts.label])
    rest.set(obj,obj.position.clone())
  const shift=(obj,x,y,z)=>{
    const r=rest.get(obj)
    obj.position.set(r.x+x,r.y+y,r.z+z)
  }
  let active=false
  function clear(){
    if(!active)return
    tools.visible=plate.visible=shade.visible=false
    holder.visible=true
    parts.glyph.rotation.y=0;parts.glyph.visible=true
    etch.restore()
    for(const pen of pens)pen.restore()
    for(const [o,position] of rest)o.position.copy(position)
    scene.background=null;light.clear()
    for(const plane of [floor,wall]){
      plane.visible=true;plane.material.opacity=1;plane.material.transparent=false
    }
    active=false
  }
  // One physical rig. The focus changes from the lower die to its relief,
  // then the travelling laser, then the space between the separated sheets.
  //      sec   yaw  pitch roll   x       y      z    screen XY    frame H/W
  const take=[
    [0,       30,-71, 21,  -.94,-1.816, .021, .316,.664, 1.26,2.22],
    [ .24,    16,-64, 31,  -.46,-1.204, .024, .394,.627, 1.91,2.68],
    [ .641,  -23,-27, 12,   .07,  .734, .014, .544,.372, 5.74,4.69],
    [ .896,  -28,-15, -8,  -.33,  .203, .075, .384,.481, 4.49,3.86],
    [1.212,   18,-39,-22,  -.26, -.375, .095, .394,.531, 2.38,3.09],
    [1.524,   33,-32,-12,  -.18, -.168, .052, .422,.476, 2.86,3.32],
    [1.762,    9,-22,  2,   .16,  .042, .106, .493,.456, 3.37,3.75],
    [2.021,  -31,-13, 21,  .689,  .606, .428, .604,.339, 4.47,4.21],
    [2.301,  -24,-41,  8,  -.27,-1.037, .353, .426,.641, 4.14,4.22],
    [2.55,    17,-54, -9,  -.39, -.706, .319, .377,.604, 3.37,3.86],
    [2.867,   27,-41,-13,   .35,  .192, .277, .594,.508, 2.62,3.65],
    [3.135,   16,-26, -1,   .49,  .908, .223, .601,.383, 2.98,3.69],
    [3.438,  -17,-10, 16,   .09,  .446, .175, .531,.329, 4.96,4.60],
    [3.711,  -26,-18,  6,  -.13,  .182, .097, .481,.436, 5.42,4.98],
    [4.067,   -4,-32, -6,  -.18,  .028, .107, .443,.438, 4.67,4.61],
    [4.405,  -53,-21,-21,   .04,  .006,-.274, .476,.421, 6.84,7.33],
    [4.668,  -74,-13,-19,   .02,  .026,-.916, .502,.432, 7.24,8.79],
    [4.867,  -83, -7,-10,     0,  .042,-.969, .496,.442, 6.84,8.55],
    [5.055,  -80,-13,  7,     0,  .119,-.708, .504,.443, 5.68,6.76],
    [5.251,  -53,-22, 15,  -.03,  .146, .032, .519,.439, 4.88,4.94],
    [5.546,  -27,-12, -4,     0,     0,    0,   .5,.453, 6.68,5.58],
    [5.72,   -26,-11, -8,     0,     0,    0,   .5,.453, 6.79,5.66]
  ]
  // Non-uniform Hermite interpolation with monotone tangents. At reversals
  // just the reversing channel slows to zero. The other axes carry the cut.
  const velocity=take.map((v,i)=>v.map((y,j)=>{
    if(!j)return 0
    const a=take[i-1],b=take[i+1]
    const l=a&&(y-a[j])/(v[0]-a[0]),r=b&&(b[j]-y)/(b[0]-v[0])
    if(!a)return r
    if(!b||l*r<=0)return 0
    return 2*l*r/(l+r)
  }))
  function shoot(q,p,w,h,focal){
    const {seconds:s,land}=q
    const k=Math.max(1,take.findIndex(v=>v[0]>=s))
    const a=take[k-1],b=take[k],span=b[0]-a[0],u=sat((s-a[0])/span)
    const v=j=>lerp(a[j],b[j],u*u*(3-2*u))+span*u*(1-u)*((1-u)*velocity[k-1][j]-u*velocity[k][j])
    const compact=curve(.68,1.32,w/h)
    // For slower libraries let the inspection angle breathe by just a few
    // degrees. The same focus point carries us back to the pilot's rail.
    const breathe=(.5-.5*Math.cos((p.hold||0)*2.32))*(1-curve(1.56,1.993,s))
    const yaw=lerp(v(1)-5.2*breathe,p.turn,land)
    const pitch=lerp(v(2)+2.65*breathe,p.tilt,land)
    const roll=lerp(v(3),p.bank,land)
    const px=lerp(w*lerp(.5,v(7),compact),p.box.x,land)
    const py=lerp(h*v(8),p.box.y,land)
    const scale=lerp(Math.min(h/v(9),w/v(10)),p.unit,curve(5.19,5.714,s))
    // Servo the lens to the same inclined equation as the print shader.
    const lock=curve(2.247,2.588,s)*(1-curve(2.98,3.445,s))
    const focusX=v(4)*(1-land)
    const focusY=lerp(v(5),Math.max(-1.91,4*(lerp(-.138,1.215,q.write)-.5))-.26*focusX,lock)*(1-land)
    const focusZ=v(6)*(1-land)
    const track=curve(4.958,5.658,s)
    const size=lerp(1.47,(11-p.slide)*scale/focal,track)
    origin.set((px-w/2)*size/scale,(h/2-py)*size/scale,-focal*size/scale)
      .applyQuaternion(neutral.quaternion).add(neutral.position)
    holder.position.copy(origin).multiplyScalar(track)
    holder.scale.setScalar(size)
    holder.quaternion.copy(neutral.quaternion)
    holder.rotateY(yaw*rad*track);holder.rotateX(pitch*rad*track);holder.rotateZ(roll*rad*track)
    camera.quaternion.copy(holder.quaternion)
    camera.rotateZ(-roll*rad);camera.rotateX(-pitch*rad);camera.rotateY(-yaw*rad)
    offset.set(focusX,focusY,focusZ).multiplyScalar(size).applyQuaternion(holder.quaternion)
    camera.position.copy(holder.position).add(offset)
    offset.set(w/2-px,py-h/2,focal).multiplyScalar(size/scale).applyQuaternion(camera.quaternion)
    camera.position.add(offset)
    camera.userData.distance=focal*size/scale
    camera.updateMatrixWorld(true)
  }
  function run(p,width,height,focal){
    const q=p.cue,{t,write:printing,engrave,burst}=q
    const diagram=t<4.307
    active=tools.visible=true
    holder.visible=true
    shoot(q,p,width,height,focal)
    const studioIn=curve(5.158,5.665,q.seconds)
    scene.background=studioIn<1?bg:null
    light.frame(q,width,height)
    for(const plane of [floor,wall]){
      plane.visible=studioIn>0;plane.material.transparent=studioIn<1
      plane.material.opacity=studioIn
    }
    shadow.material.opacity*=studioIn

    // Stage-specific material clocks. Avoid writing the logo during the case pass.
    write[0].value=diagram?-2:lerp(-.138,1.215,printing)
    write[1].value=lerp(-.39,1.39,curve(4.56,5.95,t))
    write[2].value=lerp(-.39,1.47,curve(4.84,6.28,t))
    glyphWrite.value=lerp(.193,.884,engrave)
    lock.value=lerp(-2.8,2.8,curve(5.69,6.8,t))-5.6*curve(7.15,8.19,t)+5.6*curve(8.58,9.69,t)
    const layer=burst*(1-curve(8.105,8.683,t))
    const cover=.265*(1-curve(4.53,5.66,t))+1.07*burst*(1-curve(8.32,8.77,t))
    const pcb=.14*(1-curve(4.47,5.52,t))+.49*layer
    const emblem=.037*engrave*(1-curve(6.29,6.85,t))+1.07*burst*(1-curve(8.44,8.85,t))
    plate.visible=t>=4.30&&t<8.77
    plate.position.z=.042+pcb-.12*curve(5.19,5.57,t)*(1-layer)
    const revealBoard=1-curve(5.12,5.61,t)+curve(.016,.58,layer)
    for(const [m,opacity] of plateOpacity)m.opacity=opacity*revealBoard
    plate.visible=plate.visible&&revealBoard>.001
    for(const o of parts.cover)shift(o,0,0,cover)
    shift(parts.base,0,0,-.29*layer)
    shift(parts.label,0,0,cover)
    shift(parts.glyph,0,0,cover+emblem)
    parts.glyph.visible=t>=5.53
    parts.glyph.rotation.y=.46*burst*(1-curve(8.16,8.78,t))
    const mark=parts.glyph.children[0]
    shade.userData.lensSurface=true
    shade.visible=!!mark&&t>5.83&&t<9.52
    if(mark)shade.geometry=mark.geometry
    shade.position.set(.009+emblem*.11,.146-emblem*.23,cover+.101)
    shade.material.opacity=.16*engrave*(1-curve(.026,.59,emblem))*(1-curve(9.1,9.5,t))
    for(const [i,pin] of parts.pins.entries()){
      const amt=settle(4.34+i*.037,4.93+i*.037,t)+
        curve(6.904+i*.008,7.52+i*.008,t)*settle(8.05+i*.021,8.44+i*.021,t)
      shift(pin,(i-5.5)*.026*amt,-amt*(.32+(i%3)*.116),amt*.29)
    }
    for(const o of parts.rails){
      const a=.19*settle(4.54,5.21,t)+burst*(1-curve(8.19,8.52,t))
      shift(o,Math.sign(rest.get(o).x)*.32*a,0,.22*a)
    }
    rays.frame(q,cover,write[0].value)
    code.position.z=cover+.111
    const inkIn=curve(2.096,2.331,q.seconds)*(1-curve(3.248,3.487,q.seconds))
    code.visible=inkIn>.001||q.seconds>1.79&&q.seconds<2.458
    code.material.uniforms.scan.value=q.seconds
    code.material.uniforms.exposure.value=inkIn
    for(const [i,card] of [sessions,memory].entries()){
      const a=burst*(1-curve(8.18+i*.076,8.69+i*.076,t))
      parts.legends[i].material.opacity=curve(.06,.44,a)
      card.position.x*=1-a;card.position.y*=1-a
      card.position.z=lerp(card.position.z,-1.93-i*2.11,a)
      card.rotation.z*=1-a
    }
    for(const card of cards)card.visible=!diagram
    const guidesFade=.76*curve(2.137,3.213,t)*(1-curve(5.22,5.902,t))+layer*.54
    for(const [i,g] of frames.entries()){
      g.position.z=i?cards[i].position.z+.011:cover+.087
      g.material.opacity=guidesFade*(i?.12*curve(4.02,4.72,t):.89)
      g.visible=g.material.opacity>0
    }
    for(const o of paths){o.visible=layer>0;o.material.opacity=layer*.52}
    draft.plot(q,p.hold,parts.glyph)
    holder.updateMatrixWorld(true)
    rays.project(q,camera)
    if(!diagram||t===0){
      // Let the printing dots and edge treatment leave while the glass
      // is still moving. At handover both material variants shade alike.
      const pressure=1-curve(5.251,5.594,q.seconds)
      for(const pen of pens)pen.update(pressure)
      etch.update(pressure)
    }
  }
  return {run,clear}
}

