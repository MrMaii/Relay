import * as T from './engine.js'
import {sceneColor,sceneReady} from './refraction.js'

// The offscreen pass contains the printed inserts, calibration rails and stage.
// Vary the refraction distance independently for the different cuts of glass.
function glass(tint,thickness,absorption=.5,coverage=.76){
  return new T.ShaderMaterial({
    transparent:true,depthWrite:true,
    uniforms:{
      tint:{value:new T.Color(tint)},thickness:{value:thickness},
      absorption:{value:absorption},coverage:{value:coverage},
      vaultFrame:{value:new T.Group().matrixWorld},sectionY:{value:8},writing:{value:0}
    },
    vertexShader:`
      attribute vec4 cut;
      varying vec4 facet;
      varying vec3 ray,slab,axis,facetN,vVault;
      varying float unit;
      uniform mat4 vaultFrame;
      void main(){
        vec4 p=vec4(position,1.);
        vec3 n=normal;
        #ifdef USE_INSTANCING
          p=instanceMatrix*p;
          mat3 m=mat3(instanceMatrix);
          n=m*(n/vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])));
        #endif
        ray=(modelViewMatrix*p).xyz;
        slab=position;
        axis=normal;
        facet=cut;
        facetN=normalMatrix*n;
        unit=length(modelViewMatrix[0].xyz);
        vVault=(vaultFrame*modelMatrix*p).xyz;
        gl_Position=projectionMatrix*vec4(ray,1.);
      }
    `,
    fragmentShader:`
      uniform mat4 projectionMatrix;
      uniform vec3 tint;
      uniform float thickness,absorption,coverage,sectionY,writing;
      uniform sampler2D plate;
      uniform float valid;
      varying vec4 facet;
      varying vec3 ray,slab,axis,facetN,vVault;
      varying float unit;
      float bell(float x){return exp(-x*x);}
      vec3 splitLine(float d){
        vec3 phase=vec3(d)+vec3(.84,.39,-.9);
        return exp(-phase*phase);
      }
      vec2 project(vec3 p){
        vec4 q=projectionMatrix*vec4(p,1.);
        return .5+.5*q.xy/q.w;
      }
      void main(){
        vec3 V=-normalize(ray),N=normalize(facetN),face=abs(normalize(axis));
        float nv=clamp(dot(N,V),0.,1.);
        float falloff=(1.-nv)*(1.-nv);
        // Distance to a machined edge, independent of tessellation.
        float d=.25,profile=floor(facet.w+.5);
        if(profile==1.){
          vec3 gap=facet.xyz-abs(slab);
          // The second smallest gap runs continuously round a fillet.
          d=min(max(gap.x,gap.y),min(max(gap.y,gap.z),max(gap.z,gap.x)))-.01;
        }else if(profile==2.){
          d=face.y>.9?(slab.y>0.?facet.y:facet.x)-length(slab.xz):facet.z-abs(slab.y);
        }else if(profile==3.){
          d=min(min(facet.x,1.-facet.x),min(facet.y,1.-facet.y))*.285;
        }else if(profile==4.){
          vec2 gap=facet.xy-abs(slab.xy);
          d=min(gap.x,gap.y);
          d=min(d,(facet.x+facet.y-.157-abs(slab.x+slab.y))*.7071);
          if(face.z<.8)d=min(abs(slab.z),abs(slab.z-facet.z))+.001;
        }else if(profile==5.){
          d=.14*nv*nv;
        }
        d=max(0.,d);
        float aa=clamp(fwidth(d),.002,.018);
        float width=clamp(.016+thickness*.176,.024,.081);
        if(profile==3.)width=.024;
        if(profile==4.&&face.z<.8)width=.015;
        if(profile==2.&&facet.z<.03)width=.021;
        vec2 edge=normalize(vec2(dFdx(d),dFdy(d))+vec2(.000001));
        float small=profile==2.?1.-smoothstep(.016,.056,facet.z):
                    profile==4.?1.-smoothstep(.038,.14,facet.z):0.;
        float thin=small*(profile==2.?1.-face.y:1.-face.z);
        float rim=(1.-smoothstep(.0,width*1.34,d))*(1.-thin*.53);
        vec3 polish=normalize(N-vec3(edge,0.)*(profile==3.?.076:.264)*rim);
        vec3 R=reflect(-V,polish);
        float slope=dot(R,vec3(.57,.68,.31))+.34*dot(slab,vec3(.83,-.46,.25));
        float cosT=clamp(dot(polish,V),0.,1.);
        float fres=.038+.962*pow(1.-cosT,5.);

        // Refract an off-axis ray. Measure its footprint in pixels on
        // the optical plate so the different lenses share one focus plane.
        vec2 center=project(ray);
        vec3 transmitted=refract(-V,polish,1./1.515);
        vec2 warp=project(ray+transmitted*unit*thickness)-center;
        vec2 pixel=1./vec2(textureSize(plate,0));
        float glassDepth=clamp(thickness*2.55,0.,1.);
        float surface=1.-thin*.8;
        float cylinder=profile==2.&&face.y<.5&&facet.z>.3?1.:0.;
        float globe=profile==3.||profile==5.?1.:0.;
        warp*=1.-globe*.29;
        float slabFace=profile==4.&&face.z>.85?1.:0.;
        float deep=clamp(length(warp/pixel)*.064,.0,1.)*(1.-.84*slabFace);
        float travel=max(.28,length(warp/pixel)*(.114-.047*slabFace));
        float blur=clamp(log2(max(1.,travel+.79*surface+.42*rim))+.21*glassDepth+.43*cylinder+.28*globe-.23*slabFace,.11,2.16);
        vec2 uv=center+warp*(.95+.24*rim);
        vec2 spectral=warp*(.254-.089*slabFace)+pixel*(edge*rim*1.29+vec2(.76,-.15)*glassDepth);
        spectral+=vec2(.54,.174)*pixel*(globe+.62*cylinder)+warp*deep*.03;
        vec3 beam=vec3(textureLod(plate,uv-spectral*.56,blur).r,
                       textureLod(plate,uv-spectral*.28,blur+.09).g,
                       textureLod(plate,uv+spectral*1.05,blur+.22).b);
        vec3 reverse=textureLod(plate,center-.45*warp,blur+.74).rgb;
        beam=mix(beam,reverse,.016+.085*rim);
        float blue=max(0.,beam.b-beam.r),amber=max(0.,beam.r-beam.b);
        beam.rg*=1.-vec2(.82,.64)*min(.96,blue*1.22);
        // The amber accent belongs to the ink. Only mute the complementary
        // fringe of high-contrast, neutral marks on the spectral pass.
        float printGold=smoothstep(.18,.51,beam.r-beam.g)*smoothstep(.19,.48,amber);
        beam.b+=.197*blue+mix(.78,.022,max(printGold,slabFace))*amber;
        beam.g+=.063*printGold;
        beam.g+=.024*blue;
        // Keep the deep ink visible through the glass where the print
        // is actually dark. Preserve a low-density cream edge on the red side.
        vec3 darkFilm=pow(clamp(beam,0.,1.),vec3(1.5,1.51,1.29));
        beam=mix(beam,darkFilm,.88*(1.-smoothstep(.19,.68,beam.g)));
        vec3 base=mix(vec3(.87,.90,.945),beam,valid);
        vec3 extinction=mix(vec3(1.),tint,clamp(absorption*(.91+.25*falloff+.18*rim),.0,1.));
        base*=extinction;
        // Broad white skylight on the upward surfaces, a soft navy flag
        // on the reverse cut. Narrow highlights have an antialiased width.
        float faceUp=dot(polish,normalize(vec3(-.41,.85,.34)));
        float roll=dot(R,vec3(.56,-.54,.43))+.59*slab.x+.22*slab.y-.32*slab.z;
        float box=smoothstep(-.17,-.13,roll)*(1.-smoothstep(-.13,.47,roll));
        float arc=bell((roll+.15)/max(.014,fwidth(roll)));
        float tip=bell((slope-.55)*5.);
        float polar=.5+.5*dot(edge,vec2(-.61,.792));
        float glint=clamp(.49+.42*faceUp+.25*polar+.13*R.y,.043,1.);
        float foil=.45+.55*glint;
        vec3 env=mix(vec3(.037,.067,.152),vec3(1.,1.025,1.084),smoothstep(-.83,.35,R.y+.29*R.x));
        float weight=clamp(fres*.5+.056*falloff+.007,.0,.63);
        vec3 pane=mix(base,env,weight);
        pane+=vec3(.88,.94,1.)*(.117*box+.224*arc+.135*tip*tip)*foil*surface*(.22+.78*smoothstep(.09,.74,beam.g));
        float flag=dot(R,vec3(.476,.44,.76))-.41*slab.y;
        pane*=1.-smoothstep(.18,.2,flag)*(1.-smoothstep(.2,.48,flag))*.117*surface;
        float edgeLine=bell((d-width*.146)/max(.0031,aa*1.04));
        float rimLight=bell((d-width*.568)/max(.0045,aa*1.07));
        float cutSize=clamp(width/(aa*2.2),.34,1.)*(1.-.74*thin);
        float blueSide=clamp(.32-.47*R.x-.47*R.y,.02,.96);
        float flare=clamp(.58*rim+.73*falloff,.0,1.)*blueSide;
        vec3 shore=mix(vec3(.044,.072,.151),vec3(.004,.038,.726),blueSide);
        pane=mix(pane,shore,clamp((.073+.389*blueSide)*rim+.20*flare+.225*falloff,.0,.75));
        pane*=1.-edgeLine*cutSize*(.72-.15*glint);
        float fold=smoothstep(.12,.53,1.-nv)*(1.-smoothstep(.64,.98,1.-nv));
        pane*=1.-fold*vec3(.17,.131,.076)*surface;
        float keyLight=dot(R,vec3(.683,.597,.214))+slab.y*.59-slab.z*.19;
        float streak=bell((keyLight-.45)/max(.032,fwidth(keyLight)*1.35));
        float softBox=bell((keyLight-.49)*4.3)*smoothstep(.31,.49,keyLight);
        pane+=vec3(.72,.87,.99)*(.095*softBox+.22*streak)*(.09+.52*rim+.81*falloff);
        pane+=vec3(.03,.18,1.)*bell((1.-nv-.74)*8.)*.094*surface;
        pane+=cutSize*glint*rimLight*(vec3(.23,.32,.45)+.53*splitLine((d-width*.603)/max(.004,aa)));
        pane+=vec3(.12,.38,1.)*(.083*rim+.115*falloff)*max(0.,R.y);
        pane+=vec3(.18,.24,.38)*arc*rim;
        float delta=sectionY-vVault.y;
        float stripe=0.;
        if(writing>.5||abs(delta)<.48){
          vec3 cell=floor(vVault*vec3(32.,45.,32.));
          float fleck=fract(sin(dot(cell,vec3(21.24,12.74,38.25)))*124.43);
          if(writing>.5&&delta<-.015-.115*fleck)discard;
          stripe=1.-smoothstep(.005,.024,abs(delta));
          float sparks=step(.83,fleck)*exp(-abs(delta)*12.);
          pane=mix(pane,vec3(1.,.72,.02),max(stripe,sparks));
          pane+=vec3(1.,.79,.17)*(stripe+.37*exp(-abs(delta)*9.));
        }
        float alpha=mix(coverage,.995,clamp(rim+.79*falloff+stripe,0.,1.));
        gl_FragColor=vec4(pane,alpha);
        #include <colorspace_fragment>
      }
    `
  })
}

// The static cut profile is shared by instanced pins and all the turntables.
function optics(mesh){
  const mat=mesh.material
  if(!mat.isShaderMaterial)return
  mesh.userData.lensSurface=true
  mat.uniforms.plate=sceneColor
  mat.uniforms.valid=sceneReady
  const geo=mesh.geometry
  if(geo.attributes.cut)return
  const p=geo.parameters||{},n=geo.attributes.position.count
  let dims=[0,0,0,0]
  if(geo.type==='RoundedBoxGeometry')dims=[p.width*.5,p.height*.5,p.depth*.5,1]
  if(geo.type==='CylinderGeometry')dims=[p.radiusBottom,p.radiusTop,p.height*.5,2]
  if(geo.type==='ExtrudeGeometry'){
    geo.computeBoundingBox()
    const {x,y}=geo.boundingBox.max
    dims=[x,y,p.options.depth,4]
  }
  const field=new Float32Array(n*4)
  for(let j=0;j<n;j++)field.set(dims,j*4)
  geo.setAttribute('cut',new T.Float32BufferAttribute(field,4))
}

const tau=2*Math.PI,clip=x=>Math.max(0,Math.min(1,x))
function ease(x){x=clip(x);return x*x*x*(10+x*(6*x-15))}
const lerp=(a,b,u)=>a+(b-a)*u
// A fixed, reusable set of objects. Screen locations are sampled from the layout,
// while all moving parts use local coordinates, including the scan and the dial.
export function vault(scene,parts){
  const {group,put,ink,bevel,panel,texture,graphic,yellow}=parts
  const holder=group(scene),units=new Map()
  const clearGlass=glass(0xd0edff,.372,.125,.963),smoked=glass(0x040b20,.298,.972,.985)
  const amber=glass(0xffdf29,.34,.88,.966),ice=glass(0x8bb8ff,.306,.21,.938)
  const shell=glass(0xbcdaff,.28,.15,.96),frost=glass(0xe1edfa,.173,.19,.945)
  const rim=glass(0x6b9eee,.248,.45,.88),opal=glass(0xe8f1ff,.237,.193,.923)
  const midnight=glass(0x0d1734,.222,.945,.95),slate=glass(0x33456f,.232,.79,.89)
  const white=ink(0xffffff),mint=ink(0x6affd0),graphite=ink(0x161d27)
  const cache=new Map()
  function geometry(id,fn){
    if(!cache.has(id))cache.set(id,fn())
    return cache.get(id)
  }
  function disc(g,m,r,h,y,rt=r,sz=80){
    return put(g,geometry('d'+[rt,r,h,sz],()=>new T.CylinderGeometry(rt,r,h,sz)),m,0,y,0)
  }
  function hoop(g,m,r,t,y=0,arc=tau){
    const segments=Math.max(12,Math.ceil(96*arc/tau))
    const mesh=put(g,geometry('r'+[r,t,arc],()=>new T.TorusGeometry(r,t,8,segments,arc)),m,0,y,0)
    mesh.rotation.x=-Math.PI/2
    return mesh
  }
  const box=new T.BoxGeometry(1,1,1),matrix=new T.Group()
  function copies(g,geo,m,count,make){
    const batch=new T.InstancedMesh(geo,m,count)
    for(let i=0;i<count;i++){
      matrix.position.set(0,0,0);matrix.rotation.set(0,0,0);matrix.scale.setScalar(1)
      make(matrix,i)
      matrix.updateMatrix();batch.setMatrixAt(i,matrix.matrix)
    }
    g.add(batch)
    return batch
  }
  function ticks(g,m,n,r,y,w,h,d,start=0){
    copies(g,box,m,n,(o,i)=>{
      const a=i*tau/n+start
      o.position.set(r*Math.sin(a),y,r*Math.cos(a))
      o.rotation.y=a;o.scale.set(w,h,d)
    })
  }
  // Ink on the outside goes straight to the screen. Only prints inside
  // the glass participate in the refracted pass, avoiding double text.
  function face(g,w,h,x,y,z,tex,inside=false){
    const a=graphic(g,w,h,x,y,z,tex)
    a.material.side=0
    a.userData.lensSurface=!inside
    return a
  }
  const shadowMap=texture(256,256,c=>{
    const shade=c.createRadialGradient(128,128,16,128,128,113)
    for(const [x,color] of [[0,'#6287d91c'],[.44,'#6789cd3f'],[.62,'#26385848'],[.78,'#3645812b'],[1,'#56649100']])shade.addColorStop(x,color)
    c.fillStyle=shade;c.fillRect(0,0,256,256)
  })
  const beamMap=texture(512,256,(c,w,h)=>{
    const f=c.createLinearGradient(0,0,0,h)
    f.addColorStop(0,'#ffec5a00');f.addColorStop(.65,'#bfdeff04');f.addColorStop(.96,'#7396fc30');f.addColorStop(1,'#80aeff54')
    c.fillStyle=f;c.fillRect(0,0,w,h)
    for(let j=1;j<42;j++){
      c.fillStyle=j%3?'#fffff8bc':'#ffdf0090'
      const y=(j*149)%h
      c.fillRect((j*167)%w,y,1.8,2+j%9)
    }
  })
  const caustic=texture(768,768,(c,w,h)=>{
    c.translate(w/2,h/2)
    for(let n=0;n<3;n++){
      c.save();c.rotate(n*2.16-.15)
      for(const [color,r,b] of [['#1570ed1c',265,6],['#214fc87a',254,2],['#a5e6ff8d',245,1],['#fafafb8d',239,2],['#ffbe3157',236,1]]){
        c.filter='blur('+b+'px)'
        c.strokeStyle=color;c.lineWidth=1+2*b
        c.beginPath();c.ellipse(37,12,r*.74,r*.875,.12,-.9,1.05);c.stroke()
      }
      c.restore()
    }
  })
  const receiver=texture(512,512,(c,w,h)=>{
    c.translate(w/2,h/2)
    c.strokeStyle='#121e34be';c.lineWidth=5
    c.beginPath();c.arc(0,0,203,0,tau);c.stroke()
    c.lineWidth=15
    for(let i=0;i<3;i++){
      c.beginPath();c.arc(0,0,158,.1,1.7);c.stroke()
      c.rotate(tau/3)
    }
    for(let i=0;i<24;i++){
      c.fillStyle=i%6?'#061927a0':'#172655'
      c.fillRect(-4,180,8,i%6?18:34)
      c.rotate(tau/24)
    }
    c.fillStyle='#19314c'
    for(let i=-1;i<=1;i++){
      c.beginPath()
      c.moveTo(i*55-48,70);c.lineTo(i*55+13,-70);c.lineTo(i*55+48,-70);c.lineTo(i*55-13,70);c.fill()
    }
  })
  const dial=texture(768,768,(c,w,h)=>{
    c.translate(w/2,h/2)
    for(let i=0;i<72;i++){
      c.fillStyle=i%6?'#25314d69':'#181e2b'
      c.fillRect(-1,301,i%6?2:5,i%6?8:17)
      c.rotate(tau/72)
    }
    c.font='bold 19px Mono';c.textAlign='center';c.fillStyle='#141d28'
    for(let i=0;i<4;i++){
      c.fillText(['R E L A Y','0 9 0','M E M','2 7 0'][i],0,-332);c.rotate(tau/4)
    }
  })
  const dialCover=glass(0xecf8ff,.067,.23,.972)
  function base(parent){
    const g=group(parent,0,-1.01)
    const drop=graphic(g,3.19,3.19,.04,-.221,.03,shadowMap);drop.rotation.x=-Math.PI/2
    const focus=graphic(g,3.255,3.255,0,-.218,.048,caustic);focus.rotation.x=-Math.PI/2
    disc(g,opal,.92,.07,-.166,1)
    disc(g,frost,1.01,.045,-.111,1.025)
    disc(g,slate,1.026,.052,-.061)
    disc(g,clearGlass,1.026,.033,-.018,1.003)
    disc(g,frost,.71,.016,.008)
    disc(g,opal,.684,.012,.022)
    disc(g,frost,.505,.01,.033)
    disc(g,dialCover,.475,.008,.045)
    const readout=graphic(g,.8,.8,0,.039,0,receiver)
    readout.rotation.x=-Math.PI/2
    hoop(g,frost,.986,.01,.005)
    hoop(g,frost,.664,.009,.03)
    ticks(g,ice,12,1.024,-.062,.048,.021,.008)
    const scale=face(g,2.03,2.03,0,.008,0,dial);scale.rotation.x=-Math.PI/2
    const rotor=group(g)
    for(let i=0;i<3;i++){
      hoop(rotor,yellow,1.026,.009,-.057,.39).rotation.z=i*tau/3+1.1
      hoop(rotor,white,.719,.009,.016,.28).rotation.z=i*tau/3+1.8
    }
    const scan=group(g)
    const flare=put(scan,new T.CylinderGeometry(.99,.639,1.93,72,1,true),
      new T.MeshBasicMaterial({map:beamMap,side:T.DoubleSide,transparent:true,depthWrite:false}),0,1.002,0)
    const orbit=group(g)
    const smoke=ink(0x364657);smoke.transparent=true;smoke.depthWrite=false
    hoop(orbit,smoke,1.204,.004,-.045)
    ticks(orbit,smoke,48,1.184,-.045,.009,.009,.039)
    const tracker=group(g)
    for(let i=0;i<2;i++){
      const z=i*Math.PI
      hoop(tracker,midnight,1.192,.011,-.035,.43).rotation.z=z
      hoop(tracker,yellow,1.194,.016,-.035,.21).rotation.z=z+.44
    }
    const wave=group(g)
    const light=ink(0xffe200);light.transparent=true;light.depthWrite=false
    hoop(wave,light,1.1,.008)
    const flares=copies(wave,box,light,16,(o,i)=>{
      o.position.set(1.1*Math.cos(i*.3927),0,1.1*Math.sin(i*.3927))
      o.scale.set(.013,.048,.013)
    })
    return (t,h,q,scanProgress)=>{
      rotor.rotation.y=t*.36+h*.85+q*1.1
      tracker.rotation.y=-t*.26-h*.68
      scan.rotation.y=t*.31
      flare.material.opacity=.44+h*.53
      smoke.opacity=.45+.31*h
      wave.visible=scanProgress>0&&scanProgress<1
      if(wave.visible){
        wave.position.y=.085+scanProgress*2.36
        wave.rotation.y=t*.8
        light.opacity=Math.sin(scanProgress*Math.PI)*.92
        flares.rotation.y=scanProgress*1.1
      }
    }
  }

  // Three separate solid, chamfered wafers. Their contact pins end before
  // the next wafer at the minimum spacing, even at the start of a reveal.
  const chipPrint=texture(640,480,c=>{
    c.fillStyle='#151b25'
    c.fillRect(29,37,170,5);c.fillRect(29,37,5,70)
    c.fillRect(438,448,167,5);c.fillRect(600,368,5,85)
    c.font='bold 21px Mono';c.fillText('RLY   /   P-01',60,85)
    for(let i=0;i<3;i++){
      c.fillStyle=i===0?'#ffce00':'#151b25'
      c.beginPath();c.moveTo(177+i*79,313);c.lineTo(259+i*79,148);c.lineTo(320+i*79,148);c.lineTo(238+i*79,313);c.fill()
    }
    for(let j=0;j<30;j++)c.fillRect(46+j*6,400,1+j%4,23)
  })
  function project(g){
    const pack=group(g),units=[],crystal=glass(0xfcfeff,.125,.096,.991)
    for(let j=0;j<3;j++){
      const layer=group(pack),tray=group(layer);units.push(layer)
      tray.rotation.x=-Math.PI/2
      panel(tray,ice,1.51,1.21,.113,.15,-.066,.019)
      panel(tray,j===2?crystal:j?smoked:opal,1.496,1.196,.04,.15,.079,.011)
      panel(tray,midnight,1.43,1.13,.033,.13,-.118,.01)
      bevel(tray,j===1?yellow:midnight,.56,.042,.072,-.22,-.611,-.009)
      bevel(tray,j===1?white:yellow,.23,.042,.072,.31,-.611,-.009)
      copies(tray,box,j===1?yellow:frost,14,(o,i)=>{
        o.position.set(-.538+i*.082,-.547,-.13);o.scale.set(.038,.064,.023)
      })
      copies(tray,box,rim,8,(o,i)=>{
        o.position.set(.768,.29-i*.083,0);o.scale.set(.02,.037,.081)
      })
      if(j===2)face(tray,1.47,1.135,0,0,.072,chipPrint,true)
      else bevel(tray,j?amber:midnight,1,.67,.05,0,0,.151,.022)
    }
    return (t,h,q)=>{
      pack.rotation.set(.19,-.58+Math.sin(t*.38)*.138+h*.25+q*.36,-.095)
      const d=.421+h*.066+.022*Math.sin(t*1.4)
      units.forEach((el,i)=>{el.position.y=(i-1)*d})
    }
  }

  // Segmented spherical hull built from latitude patches, with cutouts for
  // the equatorial light and two orbital sensors on concentric paths.
  function globe(g){
    const ball=group(g),inner=group(ball)
    const shellParts=[[],[],[]],cuts=new Map()
    function point(theta,lat,r){
      return [r*Math.cos(lat)*Math.sin(theta),r*Math.sin(lat),r*Math.cos(lat)*Math.cos(theta)]
    }
    function patch(v,a,b,lo,hi,r){
      if(!cuts.has(v))cuts.set(v,[])
      const attrs=cuts.get(v)
      for(let i=0;i<5;i++)for(let j=0;j<5;j++){
        const t=lerp(a,b,i/5),u=lerp(a,b,(i+1)/5),l=lerp(lo,hi,j/5),h=lerp(lo,hi,(j+1)/5)
        const s=point(t,l,r),e=point(u,l,r),p=point(t,h,r),q=point(u,h,r)
        v.push(...s,...e,...p,...e,...q,...p)
        for(const [u,vv] of [[i,j],[i+1,j],[i,j+1],[i+1,j],[i+1,j+1],[i,j+1]]){
          attrs.push(u/5,vv/5,0,v===solid?5:3)
        }
      }
    }
    const solid=[]
    for(let j=-4;j<4;j++){
      const n=[12,12,10,6][j<0?-j-1:j]
      for(let i=0;i<n;i++){
        const a=(i+j*.23)*tau/n,b=a+tau/n,l=j*tau/16,h=l+tau/16
        patch(solid,a,b,l,h,.632)
        const type=(i+j*7+64)%13
        if(type===5||type===8)continue
        patch(shellParts[type===3?2:type===2||type===9?1:0],a+.027,b-.027,l+(j===0?.082:.02),h-(j===-1?.082:.02),.687)
      }
    }
    function skin(verts,m){
      const geo=new T.BufferGeometry()
      geo.setAttribute('position',new T.Float32BufferAttribute(verts,3))
      geo.setAttribute('normal',new T.Float32BufferAttribute(verts.map(x=>x/(verts===solid?.632:.687)),3))
      geo.setAttribute('cut',new T.Float32BufferAttribute(cuts.get(verts),4))
      put(inner,geo,m,0,0,0)
    }
    skin(solid,glass(0xe6f1ff,.362,.15,.99))
    // A hollow core with two embedded sets of latitude and longitude rings.
    // Both are seen through the moving shell in the optical pass.
    const lattice=group(inner),wire=ink(0x8896ac),meridian=geometry('meridian',()=>new T.TorusGeometry(.392,.007,6,72))
    copies(lattice,meridian,wire,3,(o,i)=>{o.rotation.y=i*tau/6})
    copies(lattice,meridian,wire,3,(o,i)=>{
      const phi=(i-1)*.61
      o.position.y=.392*Math.sin(phi)
      o.rotation.x=-Math.PI/2
      o.scale.setScalar(Math.cos(phi))
    })
    const facets=[glass(0xf4f8ff,.446,.145,.994),glass(0x142971,.47,.59,.986),glass(0xffdc3e,.42,.895,.95)]
    shellParts.forEach((v,i)=>skin(v,facets[i]))
    hoop(ball,yellow,.65,.014).userData.lensSurface=true
    hoop(ball,frost,.745,.012)
    const tracks=[]
    for(let i=0;i<2;i++){
      const a=group(g);tracks.push(a)
      a.rotation.set(i?1.04:-.34,.23,i?-.54:.77)
      const r=i?.992:.862
      hoop(a,i?rim:midnight,r,i?.014:.026)
      hoop(a,i?yellow:frost,r+.023,.01,0,3.21)
      const carriage=group(a,0,0,r)
      bevel(carriage,midnight,.22,.109,.082,0,0,0,.018)
      bevel(carriage,yellow,.147,.066,.014,0,0,.045)
      bevel(carriage,yellow,.147,.066,.014,0,0,-.045)
    }
    return (t,h,q)=>{
      ball.rotation.z=-.42+.11*h
      inner.rotation.y=t*.32+q*1.2
      tracks[0].rotation.y=2.42-t*.37+q*1.23
      tracks[1].rotation.y=t*.39+h*1.2
    }
  }

  function cylinder(g){
    const rotor=group(g),caps=[]
    disc(rotor,shell,.387,.88,0)
    ticks(rotor,ice,3,.392,0,.032,.802,.017)
    ticks(rotor,yellow,3,.407,.313,.026,.124,.016,.147)
    disc(rotor,glass(0xf7fbff,.367,.24,.996),.486,.88,0)
    const core=texture(512,420,c=>{
      c.fillStyle='#161c21'
      for(let i=-1;i<=1;i++){
        const x=236+i*99
        c.beginPath();c.moveTo(x-71,320);c.lineTo(x+39,90);c.lineTo(x+119,90);c.lineTo(x+9,320);c.fill()
      }
    })
    const plate=graphic(g,.723,.572,0,.027,0,core)
    plate.rotation.x=-.24
    for(const sign of [-1,1]){
      const part=group(g);caps.push(part)
      part.rotation.x=sign<0?Math.PI:0
      disc(part,smoked,.52,.112,.056,.578)
      disc(part,ice,.579,.032,.128)
      disc(part,clearGlass,.608,.177,.234,.576)
      disc(part,frost,.575,.043,.345,.566)
      disc(part,smoked,.47,.032,.383,.461)
      disc(part,ice,.295,.024,.411)
      disc(part,slate,.239,.01,.429)
      disc(part,yellow,.159,.012,.44,.159,6)
      ticks(part,ice,16,.585,.228,.046,.078,.018)
      ticks(part,opal,16,.4,.403,.017,.013,.054)
      hoop(part,yellow,.54,.012,.027)
    }
    const cage=group(g)
    ticks(cage,frost,3,.557,0,.047,.867,.045,.224)
    ticks(cage,rim,3,.589,0,.014,.764,.013,.224)
    const rings=group(g)
    for(let i=0;i<3;i++)hoop(rings,i===1?yellow:midnight,.786,.013,0,1.6).rotation.z=i*tau/3
    return (t,h,q)=>{
      g.rotation.z=.23-.15*h
      rotor.rotation.y=-t*.63
      cage.rotation.y=t*.27+.8+q*.9
      caps.forEach((a,i)=>{
        a.position.y=(i?1:-1)*(.443+h*.043)
        a.rotation.y=-t*.27+q*.8
      })
      rings.position.y=Math.sin(t*1.94)*.31
      rings.rotation.y=-t*.61
    }
  }

  function modules(g){
    const items=[]
    for(let i=0;i<8;i++){
      const x=i&1?1:-1,y=i&2?1:-1,z=i&4?1:-1
      const v=group(g)
      items.push({v,x,y,z})
      const hot=i===7,m=hot?amber:[0,3,5].includes(i)?smoked:clearGlass
      bevel(v,m,.606,.606,.606,0,0,0,.057)
      const cap=group(v)
      if(z<0)cap.rotation.y=Math.PI
      bevel(cap,m===smoked?frost:rim,.24,.045,.02,0,-.182,.312)
      bevel(cap,m===smoked?yellow:midnight,.086,.045,.021,.172,-.182,.312)
      if(hot){
        bevel(cap,graphite,.28,.055,.019,0,.05,.309).userData.lensSurface=true
        bevel(cap,graphite,.055,.28,.019,0,.05,.309).userData.lensSurface=true
        bevel(cap,yellow,.4,.012,.4,0,.305,0,.006).userData.lensSurface=true
      }else{
        const side=group(v)
        side.rotation.y=x*Math.PI/2
        copies(side,box,m===smoked?frost:midnight,3,(o,j)=>{
          o.scale.set(.046,.231,.014);o.position.set(-.092+j*.094,.052,.309);o.rotation.z=-.35
        })
      }
    }
    return (t,h,q)=>{
      g.rotation.set(.21,-.56+Math.sin(t*.47)*.15+h*.38+q*.42,.12)
      const r=.339+.043*h+.008*Math.sin(t*1.7)
      for(const {v,x,y,z} of items)v.position.set(r*x,r*y+(x+y+z===3?.074+h*.068:0),r*z)
    }
  }

  function terminal(g){
    const body=group(g),display=group(body,0,.12,.124)
    panel(body,smoked,1.27,1.671,.216,.185,-.135,.045)
    panel(body,frost,1.253,1.634,.065,.156,.073,.02)
    panel(body,midnight,1.18,1.564,.065,.139,.142,.02)
    const front=texture(536,636,(c,w,h)=>{
      c.fillStyle='#081528f4';c.fillRect(0,0,w,h)
      c.strokeStyle='#8498ae45'
      for(let i=0;i<36;i++){
        c.beginPath();c.moveTo(i*26,0);c.lineTo(i*26,h);c.moveTo(0,i*26);c.lineTo(w,i*26);c.stroke()
      }
      c.fillStyle='#f5f8fe';c.font='bold 28px Mono';c.fillText('AGENTS  /  MD',38,61)
      c.fillRect(39,87,445,3)
      c.strokeStyle='#ffffff';c.lineWidth=58;c.beginPath()
      c.moveTo(103,191);c.lineTo(230,302);c.lineTo(103,417);c.stroke()
      for(let i=0;i<4;i++){
        c.fillStyle=i===1?'#ffc800':'#8696ab'
        c.fillRect(44,505+i*29,192+i*48,8);c.fillRect(143+i*48,505+i*29,12,8)
      }
    })
    face(display,1.04,1.218,0,0,.111,front,true)
    const cursor=bevel(display,yellow,.294,.093,.033,.187,-.19,.136)
    bevel(body,amber,.731,.146,.056,.084,-.638,.229,.013)
    copies(body,box,midnight,7,(o,i)=>{
      o.position.set(-.169+.045*i,-.644,.263);o.scale.set(.019,.094,.015);o.rotation.z=-.31
    })
    panel(body,glass(0xe3f2fe,.028,.31,.941),1.128,1.295,.046,.1,.285,.008).position.y=.12
    for(let j of [-1,1]){
      bevel(body,rim,.095,1.034,.243,j*.667,-.017,-.02,.02)
      copies(body,box,frost,11,(o,i)=>{
        o.position.set(j*.721,.342-i*.073,-.02);o.scale.set(.022,.035,.183)
      })
    }
    bevel(body,mint,.09,.038,.021,.314,-.644,.257)
    return (t,h,q)=>{
      body.rotation.set(-.06,-.41+h*.39+.129*Math.sin(t*.7)+q*.41,-.076)
      cursor.scale.x=.73+.26*Math.sin(t*3.24)
    }
  }
  function card(g){
    const film=texture(1024,780,()=>{}),back=group(g)
    panel(g,smoked,1.756,1.544,.192,.159,-.094,.026)
    panel(g,frost,1.733,1.523,.045,.153,.125,.014)
    panel(g,clearGlass,1.693,1.478,.057,.146,.189,.013)
    panel(g,rim,1.705,1.493,.054,.135,-.19,.017)
    panel(g,midnight,1.532,1.214,.023,.11,-.238,.01)
    back.rotation.y=Math.PI
    face(back,1.352,1.037,0,0,.259,chipPrint)
    bevel(g,slate,.128,1.29,.033,-.726,.025,.265)
    bevel(g,yellow,.125,.866,.024,-.726,.23,.296)
    for(let i=0;i<2;i++){
      bevel(g,midnight,.046,.785,.158,(i?1:-1)*.919,-.04,.027)
      const pin=group(g,(i?1:-1)*.927)
      copies(pin,box,amber,11,(o,j)=>{
        o.position.set(i?.018:-.018,.273-.062*j,.032);o.scale.set(.014,.037,.132)
      })
      for(let j of [-1,1]){
        const screw=group(g,(i?.737:-.565),.603*j,.271)
        screw.rotation.x=Math.PI/2
        disc(screw,ice,.04,.024,0,.04,20)
        disc(screw,slate,.02,.007,.014,.02,6)
      }
    }
    const contact=group(g,0,-.728,.248)
    bevel(contact,smoked,.91,.087,.048,0,0,0)
    copies(contact,box,amber,14,(o,i)=>{
      o.position.set(-.386+i*.06,0,.028);o.scale.set(.042,.084,.017)
    })
    face(g,1.366,1.10,.086,0,.273,film)
    function write(data){
      const {width:w,height:h}=film.image,c=film.image.getContext('2d')
      c.clearRect(0,0,w,h)
      c.fillStyle='#151b25'
      c.font='bold 44px Mono';c.fillText('RLY   /   '+data.type,12,58)
      c.fillRect(12,100,w-23,5)
      c.font='700 332px Barlow, Arial';c.fillText(String(+data.index+1).padStart(3,'0'),2,419,610)
      c.font='bold 64px "Segoe UI","Microsoft YaHei"'
      let label=Array.from(data.title)
      if(label.length>32)label.length=32
      while(c.measureText(label.join('')+'…').width>w-28)label.pop()
      c.fillText(label.join('')+(label.join('')===data.title?'':'…'),8,556)
      c.fillRect(12,615,w-23,5)
      c.font='bold 39px Mono';c.fillText(data.vendor.toUpperCase()+'  /  MD',11,709)
      for(let i=0;i<52;i++)c.fillRect(624+i*7,667,1+(i*13)%5,46)
      printed=data.index
      film.needsUpdate=true
    }
    const sigils=group(g,.562,.135,.295)
    for(let j=0;j<3;j++)bevel(sigils,j===2?yellow:midnight,.084,.393,.047,-.113+.114*j,0,0).rotation.z=-.327
    let id='',angle=0,start=0,end=0,active,printed
    return (t,h,q,data,progress,dir)=>{
      if(active!==data.id){
        if(!dir){angle=0;id=data.id;write(data)}
        start=angle%tau
        end=dir>0?(Math.floor(start/tau)+1)*tau:dir<0?(Math.ceil(start/tau)-1)*tau:0
        if(dir&&Math.abs(end-start)<Math.PI*.97)end+=dir*tau
        active=data.id
      }
      angle=lerp(start,end,ease(progress))
      // A single live face turns away, changes its ink, then returns. If a
      // frame is skipped or motion is reduced always present the latest id.
      if((id===active&&printed!==data.index)||(id!==active&&(Math.cos(angle)<-.3||progress>.59))){
        write(data);id=active
      }
      g.rotation.set(-.096,-.38+angle+.08*Math.sin(t*.64)+h*.23,-.054)
    }
  }
  const build={project,global:globe,default:cylinder,skills:modules,agents:terminal,file:card}
  // Compute a common cut plane across separate meshes. Each group has its
  // own uniforms, and the physical materials used by the home view stay intact.
  function scanner(stage,payload){
    const toStage={value:stage.matrixWorld.clone()},sheet={value:4},build={value:0}
    const variants=new Map()
    payload.traverse(obj=>{
      if(!obj.isMesh)return
      const original=obj.material
      if(!variants.has(original)){
        // Keep the shared frame texture bound by identity. Cloning a live
        // render-target uniform would leave the next model without a plate.
        const m=original.isShaderMaterial?
          glass(original.uniforms.tint.value,original.uniforms.thickness.value,original.uniforms.absorption.value,original.uniforms.coverage.value):
          original.clone()
        if(m.isShaderMaterial){
          Object.assign(m.uniforms,{vaultFrame:toStage,sectionY:sheet,writing:build})
        }else m.onBeforeCompile=shader=>{
          Object.assign(shader.uniforms,{vaultFrame:toStage,sectionY:sheet,writing:build})
          shader.vertexShader='varying vec3 vVault;\nuniform mat4 vaultFrame;\n'+shader.vertexShader.replace('#include <project_vertex>',`
            vec4 localVertex=vec4(transformed,1.);
            #ifdef USE_INSTANCING
              localVertex=instanceMatrix*localVertex;
            #endif
            vVault=(vaultFrame*modelMatrix*localVertex).xyz;
            #include <project_vertex>
          `)
          shader.fragmentShader='varying vec3 vVault;\nuniform float sectionY;\nuniform float writing;\n'+shader.fragmentShader
          .replace('#include <clipping_planes_fragment>',`
            #include <clipping_planes_fragment>
            vec3 cell=floor(vVault*vec3(32.,45.,32.));
            float fleck=fract(sin(dot(cell,vec3(21.24,12.74,38.25)))*124.43);
            float delta=sectionY-vVault.y;
            if(writing>.5&&delta<-.015-.115*fleck)discard;
          `).replace('#include <opaque_fragment>',`
            float tick=1.-smoothstep(.009,.03,abs(delta));
            float dots=exp(-abs(delta)*11.)*step(.78,fleck);
            float tail=exp(-abs(delta)*6.)*(.52+.38*cos(vVault.y*190.));
            outgoingLight=mix(outgoingLight,vec3(1.,.78,.005),max(tick,dots*.88));
            outgoingLight+=vec3(1.,.71,.045)*(tail*.83+tick*.42);
            #include <opaque_fragment>
          `)
        }
        if(!m.isShaderMaterial)m.customProgramCacheKey=()=>'relay-vault-scan'
        variants.set(original,m)
      }
      obj.material=variants.get(original)
    })
    return (v,materialize)=>{
      toStage.value.copy(stage.matrixWorld).invert()
      sheet.value=v<1&&(v>0||materialize)?-.925+2.36*v:4
      build.value=materialize?1:0
    }
  }
  const ticksMap=texture(768,768,(c,w,h)=>{
    c.translate(w/2,h/2)
    for(let i=0;i<120;i++){
      if(i%30<14){
        c.fillStyle=i%5?'#526781aa':'#232e3b'
        c.fillRect(-1.1,338,i%5?2.2:4,i%5?6:15)
      }
      c.rotate(tau/120)
    }
    for(let i=0;i<4;i++){
      c.lineWidth=1.7;c.strokeStyle='#64788f80'
      c.beginPath();c.arc(0,0,329,-.12,.8);c.stroke()
      c.fillStyle='#131922';c.fillRect(-12,326,21,7)
      c.fillStyle='#ffce00';c.fillRect(12,326,11,7)
      c.rotate(Math.PI/2)
    }
  })

  // A printed calibration target behind each object gives the polished
  // faces real marks to magnify, including on blank workspaces.
  const bench=texture(768,768,(c,w,h)=>{
    c.translate(w/2,h/2)
    c.strokeStyle='#314d882b';c.lineWidth=2.4
    c.beginPath();c.arc(0,0,274,0,tau);c.stroke()
    c.save();c.clip()
    for(let i=-3;i<=3;i++){
      c.beginPath();c.moveTo(i*78,-276);c.lineTo(i*78,276)
      c.moveTo(-276,i*78);c.lineTo(276,i*78);c.stroke()
    }
    for(let i=-3;i<=3;i++)for(let j=-3;j<=3;j++){
      c.fillStyle=i||j?'#12234f65':'#152963'
      c.fillRect(i*78-2,j*78-8,4,16)
      c.fillRect(i*78-8,j*78-2,16,4)
    }
    c.restore()
    for(let i=0;i<4;i++){
      c.fillStyle='#151d2980'
      c.fillRect(-34,234,68,7)
      c.fillRect(-4,210,8,24)
      c.rotate(tau/4)
    }
  })
  function create(type){
    const mount=group(holder),stage=group(mount),pivot=group(stage),object=group(pivot)
    const plinth=base(stage),move=build[type](object)
    const orbit=face(stage,2.69,2.69,0,-.183,-1.22,ticksMap)
    orbit.rotation.x=-.33
    if(type!=='agents'&&type!=='file'){
      const etch=graphic(stage,2.2,2.2,0,-.092,-1.18,bench)
      etch.rotation.x=-.29
    }
    const port=group(mount,1.236,.1,0)
    const sweep=scanner(stage,pivot)
    stage.traverse(obj=>{if(obj.isMesh)optics(obj)})
    return {mount,stage,pivot,port,object,move,plinth,orbit,sweep,stamp:-1}
  }
  let oldBoxes=new Map(),lastKey,lastGallery,transition,staying=false
  function set({slots,progress,gallery,time:t,quiet,key,dir,data,px,py,yaw},anchor){
    if(lastKey!==key){
      transition=null
      staying=!gallery&&lastGallery===false&&slots[0]&&oldBoxes.has(slots[0].kit)
      if(!quiet&&lastGallery!==gallery&&innerWidth>=800){
        const keep=slots.find(s=>oldBoxes.has(s.kit))
        if(keep)transition={kit:keep.kit,from:oldBoxes.get(keep.kit),width:innerWidth,departing:oldBoxes}
      }
      lastKey=key;lastGallery=gallery
    }
    if(progress>=1||transition?.width!==innerWidth)transition=null
    oldBoxes=new Map()
    for(const a of units.values())a.mount.visible=false
    if(transition&&!gallery&&progress<.22){
      for(const type of transition.departing.keys()){
        if(type===transition.kit)continue
        const item=transition.departing.get(type),home=transition.from
        // A rapid second click can arrive before the previous return has
        // finished. Retire any bay still moving across the chosen position.
        if(Math.abs(item.x-home.x)<1.22*(item.scale+home.scale))continue
        const {mount,stage}=units.get(type)
        mount.visible=true
        stage.scale.setScalar(Math.max(.001,1-ease(progress/.22)))
      }
    }
    for(const {kit,b,i,over} of slots){
      if(b.w<1||b.h<1||b.y+b.h/2<0||b.y-b.h/2>innerHeight)continue
      const unit=stageKit(kit)
      const {mount,stage,object,pivot,move,plinth,orbit,sweep}=unit
      mount.visible=true
      const file=kit==='file',h=quiet?0:over
      let x=b.x,y=b.y,scale=Math.min(b.w/(gallery?2.57:2.86),b.h/3.25)
      if(file){
        const nav=innerWidth<800?37:54
        scale=Math.min(b.w/2.86,(b.h-nav)/3.15)
        y-=nav*.51
      }
      // The selected turntable moves on its own. On return the neighbours
      // unfold only after it has landed in the correct bay.
      let reveal=gallery?ease((progress-i*.059)/.66):ease(progress/.72)
      if(transition?.kit===kit){
        const u=gallery?ease(progress/.73):ease((progress-.21)/.69),a=transition.from
        x=lerp(a.x,x,u);y=lerp(a.y,y,u)-Math.sin(u*Math.PI)*13
        scale=lerp(a.scale,scale,u);reveal=1
      }else if(transition&&gallery)reveal=ease((progress-.71)/.29)
      if(staying||file&&dir)reveal=1
      oldBoxes.set(kit,{x,y,scale})
      const face=Math.atan((innerWidth/2-x)/Math.max(innerWidth*.74,innerHeight*1.13))*180/Math.PI
      const rx=16.5+py*2.1,ry=face*.83+px*3.8
      anchor(mount,{x,y},.55,rx,ry,0,scale)
      if(mount.scale.x<=0){mount.visible=false;continue}
      stage.scale.setScalar(transition&&transition.kit!==kit?Math.max(.001,reveal):.8+reveal*.2)
      const phase=quiet?0:t+Object.keys(build).indexOf(kit)*.83
      const motion=quiet?0:Math.sin(phase*1.34)*.026
      const wave=!quiet&&file&&dir?Math.sin(progress*Math.PI):0
      // Minimum vertical clearance is independent of the orbital motion.
      // The horizontal rings sit below -0.96, all items float around +0.25.
      pivot.position.y=.255+h*.08+motion+wave*.09+(1-reveal)*.126
      pivot.rotation.y=gallery?0:yaw
      object.scale.setScalar((.64+.36*reveal)*(file?1.088:1))
      move(phase,h,1-reveal,data,progress,dir)
      if(h>.06&&!unit.hot)unit.stamp=t
      unit.hot=h>.06
      const rebuild=!staying&&!transition&&!file&&progress<1
      const trace=quiet?1:progress<1?ease((progress-(gallery?i*.045:0))/.85):ease((t-unit.stamp)/.72)
      plinth(phase,h,1-reveal,trace)
      orbit.material.opacity=(gallery?.12+.8*h:.79)*reveal
      orbit.rotation.z=phase*.075+h*.49
      stage.updateMatrixWorld(true)
      sweep(trace,rebuild)
    }
    return !gallery&&slots.length&&units.get(slots[0].kit)?.port
  }
  const backdrop=texture(2048,1366,(c,w,h)=>{
    const sky=c.createLinearGradient(0,0,0,h)
    for(const [k,color] of [[0,'#a5b1c0'],[.34,'#cdd5dd'],[.49,'#f1f3f6'],[.65,'#f7f8f9'],[1,'#b8c2ce']])sky.addColorStop(k,color)
    c.fillStyle=sky;c.fillRect(0,0,w,h)
    c.save();c.translate(920,760);c.rotate(.45)
    for(const [x,d] of [[-655,46],[-474,125],[298,185],[629,93]]){
      c.fillStyle='#ffffff55';c.fillRect(x,-1150,d,2350)
      c.fillStyle='#51698414';c.fillRect(x+d,-1150,3,2350)
      c.fillStyle='#ffffff88';c.fillRect(x-8,-1150,2,2350)
    }
    c.restore()
    for(let x=0;x<w;x+=116){
      c.fillStyle='#263c6010';c.fillRect(x,0,1,h)
      for(let y=0;y<h;y+=116){
        c.fillStyle='#34486230';c.fillRect(x-3,y,7,1);c.fillRect(x,y-3,1,7)
      }
    }
    for(let j=0;j<h;j+=116){
      c.fillStyle='#233b5d0d';c.fillRect(0,j,w,1)
    }
  })
  function stageKit(key){
    if(!units.has(key))units.set(key,create(key))
    return units.get(key)
  }
  return {set,holder,backdrop,stageKit}
}

