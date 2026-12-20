import * as T from './engine.js'
import {curve} from './sequence.js'

// Two exposures of the live framebuffer. Only selected rows may hold a
// previous sample. The camera, the card and the progress dial never pause.
export function tear(renderer,texture){
  const sheet=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,0,1)
  const src={value:null},held={value:null},film={value:new T.Vector3()}
  const amount={value:new T.Vector3()},rail={value:new Float32Array(4)}
  const printWindow={value:new T.Vector3()}
  const sweep={value:0},energy={value:0},phase={value:0}
  const typePage={value:texture(16*48,56,c=>{
    c.fillStyle='#fff';c.textAlign='center';c.textBaseline='middle'
    c.font='bold 42px Consolas, monospace'
    Array.from('01+/:=01.#*[]10%').forEach((s,i)=>c.fillText(s,24+i*48,29))
  })}
  const mat=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,
    uniforms:{src,held,typePage,film,amount,rail,printWindow,sweep,energy,phase},
    vertexShader:`varying vec2 uvFilm;
      void main(){uvFilm=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
      varying vec2 uvFilm;
      uniform vec3 film,amount;
      uniform float sweep,energy,phase;
      uniform sampler2D src,held,typePage;
      uniform vec4 rail;
      uniform vec3 printWindow;
      float hash(vec2 q){
        vec3 p=fract(q.xyx*vec3(.1031,.103,.0973));
        p+=dot(p,p.yzx+33.33);
        return fract((p.x+p.y)*p.z);
      }
      float pigment(vec3 c){
        float l=dot(c,vec3(.26,.61,.13));
        return 1.-smoothstep(.412,.826,min(l,.29+.71*c.b));
      }
      vec2 clip(vec2 u){return clamp(u,.5/film.xy,1.-.5/film.xy);}
      vec3 readInk(vec2 u){return texture2D(src,clip(u)).rgb;}
      vec3 picture(vec2 u){return sRGBTransferEOTF(texture2D(src,clip(u))).rgb;}
      // The projected leading edge of the plate is the optical zero.
      // Sample the exposed side and carry its actual pigments up each fibre.
      vec3 expose(vec2 uv){
        float u=(uv.x-rail.x)/max(rail.z,.00001);
        float line=rail.y+rail.w*u;
        float gap=uv.y-line;
        float d=abs(gap);
        float x=abs(u-.5);
        vec3 c=readInk(uv);
        if(x>.81||gap<-.109||gap>.325)return c;
        float thick=max(.00073,.8/film.y);
        float stock=printWindow.x-(u-.5)*.6734;
        float media=1.-smoothstep(1.905,2.045,abs(stock));
        float head=(1.-smoothstep(.475,.506,x))*media;
        // Retract the fibres into the last unprinted fraction of the face.
        float top=mix(printWindow.y,printWindow.z,u)-line;
        float fin=floor(u*295.);
        float group=floor(u*43.);
        float tap=hash(vec2(fin,19.)),seed=hash(vec2(group,12.));
        float speed=hash(vec2(fin,6.));
        float edge=.008+.177*pow(seed,2.)+.079*tap*tap;
        float height=min(edge*(.205+tap*.78),max(0.,top*(.24+.96*tap)));
        float mask=step(.38,tap)*step(.094,seed)*head*smoothstep(.002,.009,gap);
        mask*=1.-smoothstep(height,height+1.2*thick,gap);
        float focus=abs(u-.5-.434*sin((film.z-2.171)*8.916));
        float trail=exp(-focus*8.);
        if(mask>0.){
          float cold=hash(vec2(group,49.));
          float k=mask*(.26+.42*seed+.32*speed);
          vec2 ref=vec2(uv.x,line-.019-.084*cold-gap*(.018+.112*speed));
          vec3 ink=readInk(ref)*(.46+.64*speed);
          ink=mix(ink,vec3(.959,.979,1.),step(.95,tap));
          ink=mix(ink,vec3(1.,.825,.007),step(.984,speed));
          float tip=(1.-smoothstep(0.,.0016,height-gap))*mask;
          c=mix(c,ink,k*energy);
          c+=vec3(.38,.42,.54)*tip*energy;
        }
        float rim=exp(-d*80.)*head;
        float streak=exp(-d*287.)*(1.-smoothstep(.48,.76,x))*media;
        float moving=exp(-focus*53.);
        float halo=exp(-d*36.)*head*trail;
        float glint=exp(-d*84.)*moving*head;
        float core=(1.-smoothstep(thick*.62,thick*1.9,d))*head;
        vec3 color=mix(vec3(1.,.682,.123),vec3(.327,.674,1.),smoothstep(-.004,.008,-gap));
        c*=1.-.155*head*energy*exp(-abs(gap-.053)*11.);
        c=mix(c,color,energy*(.41*rim+.24*streak));
        c+=energy*(.51*core+.37*glint+.086*rim+halo*vec3(.31,.37,.494)+trail*streak*.48);
        return c;
      }
      vec3 registerInk(vec2 uv,vec2 aspect,vec2 P){
        // In a narrow window scale the ink and the displaced rows to the
        // smaller projection of the plate, keeping the outer stage quiet.
        float framing=min(1.,aspect.x/.94);
        float tick=floor(film.z*23.);
        P=(P-vec2(0.,.042))/framing+vec2(0.,.042);
        float span=(1.-smoothstep(.284,.472,abs(P.x)))*(1.-smoothstep(.296,.417,abs(P.y-.04)));
        float halfRow=floor(P.y*41.),line=floor(P.y*237.);
        float seed=hash(vec2(halfRow,2.));
        float thin=hash(vec2(line,tick));
        // Cut the exposure into broad, held banks and fine, moving scan rows.
        float b=amount.y*span;
        float slice=step(.68,seed)+step(.908,thin);
        float dx=(.156*(seed-.45)*step(.68,seed)+.217*(thin-.56)*step(.908,thin))*b;
        vec2 sampleUV=uv+vec2(framing*dx/aspect.x,0.);
        if(amount.x>.001){
          float bar=floor(P.x*52.);
          float wire=floor(P.x*341.);
          float a=hash(vec2(bar,3.)),f=hash(vec2(wire,42.));
          float m=mix(a,f,.33+.6*step(.64,a));
          float y=.541+(hash(vec2(bar,24.))-.5)*.322;
          float cut=hash(vec2(wire,3.));
          float top=.707+mix(a,cut,.31)*.246;
          float bottom=.141+.128*hash(vec2(bar,4.));
          float reach=smoothstep(bottom,bottom+.003,uv.y)*(1.-smoothstep(top,top+.002,uv.y));
          float lobe=1.-smoothstep(.203,.354,abs(P.x));
          float k=clamp(amount.x*(1.045+.43*m)-.117,0.,1.)*step(.165,m)*reach*lobe*span;
          // On the glass strike, pull just the leading filaments; leave
          // enough of the raised account outline visible between them.
          if(film.z>3.)k*=step(.65,f)*(.36+.64*step(.18,abs(P.y-.043)));
          sampleUV.y=mix(sampleUV.y,y+(sampleUV.y-y)*(.007+.058*cut)+(f-.5)*.043,k);
        }
        vec3 c=readInk(sampleUV);
        if(amount.x>.001){
          vec3 now=readInk(uv);
          float pickup=max(pigment(c),pigment(now)*.36);
          c=mix(now,c,max(b,.163+.837*smoothstep(.044,.375,pickup)));
        }
        float heldWeight=step(.66,hash(vec2(floor(P.y*25.),9.)))*b;
        if(heldWeight>.01)c=mix(c,texture2D(held,clip(sampleUV)).rgb,heldWeight);
        if(abs(dx)>.001){
          vec2 fringe=vec2((1.4+2.87*thin)*b/film.x,0.);
          c.r=readInk(sampleUV+fringe).r;
          c.b=readInk(sampleUV-fringe).b;
        }
        vec2 resolution=vec2(93.,78.)*mix(1.,.72,1.-framing);
        vec2 grid=P*resolution;
        vec2 tile=floor(grid),block=floor(grid/vec2(6.,4.));
        float bank=hash(block);
        float zone=abs(P.x-(phase-.5)*.694+.069*(bank-.5)+P.y*.081);
        float travelling=1.-smoothstep(.044,.274,zone);
        float signal=amount.z*span*(.34+.66*travelling);
        if(signal>.002){
          vec2 center=sampleUV+framing*(.5-fract(grid))/resolution/aspect;
          vec3 plate=readInk(center);
          float dark=max(pigment(plate),.62*pigment(c));
          float index=floor(hash(tile+floor(film.z*14.))*16.);
          if(bank<.347)index=floor(bank*16.);
          if(bank>.74)index=mod(tile.x+tile.y+tick,2.);
          vec2 cell=fract(grid);
          vec2 letterUV=vec2((index+cell.x)/16.,cell.y);
          float letter=texture2D(typePage,letterUV).a;
          vec3 neg=vec3(.081,.115,.171);
          vec3 clear=vec3(.897,.919,.945);
          float invert=step(.815,bank);
          vec3 paper=mix(clear,neg,invert),accent=mix(neg,clear,invert);
          if(bank>.943)accent=vec3(1.,.835,.023);
          vec3 proof=mix(paper,accent,letter*(.41+.59*dark));
          float gate=signal*smoothstep(.105,.221,dark)*(.75+.25*travelling);
          c=mix(c,proof,gate);
          c=mix(c,neg,step(.67,bank)*(1.-dark)*letter*signal*.52);
          // A fleeting contact print. Only the moving subject becomes
          // typography. Dark glass produces denser strokes and negative
          // cells share one exposure across a group of adjacent scan lines.
          float stamp=smoothstep(.64,.98,amount.z);
          float frost=stamp*span*min(1.,1.54*dark);
          float bandRow=floor((P.y+.027)*16.);
          vec2 tileGroup=vec2(floor((P.x+.015)*9.),bandRow);
          float tag=hash(tileGroup+floor(film.z*3.));
          float reversal=step(.63,tag);
          vec3 sheetColor=mix(vec3(.955,.969,.98),vec3(.054,.079,.133),reversal);
          vec3 carbon=mix(vec3(.031,.069,.122),vec3(.943,.97,.99),reversal);
          if(tag>.93)carbon=vec3(1.,.81,.016);
          float etched=smoothstep(.046,.773,letter+.106*dark);
          vec3 impression=mix(sheetColor,carbon,etched);
          c=mix(c,impression,frost*(.68+.32*travelling));
          // Register a few inverted slats for a held three-frame interval.
          float shutter=step(.842,tag)*b*dark*(1.-.78*stamp);
          c=mix(c,vec3(.973,.991,1.)-c.rrr*.94,shutter);
        }
        if(slice>0.&&b>.01){
          float width=.026+.102*seed;
          float x=abs(P.x-(hash(vec2(line,5.))-.5)*.67);
          float bit=step(x,width)*step(.817,thin)*step(.24,fract(P.y*237.));
          c=mix(c,thin>.94?vec3(1.,.802,.025):vec3(.078,.106,.151),bit*b);
        }
        return c;
      }
      void main(){
        vec2 uv=uvFilm,aspect=vec2(film.x/film.y,1.);
        vec2 P=(uv-.5)*aspect;
        if(sweep<=0.){
          vec3 c=energy>.0?expose(uv):registerInk(uv,aspect,P);
          gl_FragColor=vec4(c,1.);
          return;
        }
          float u=sweep;
          // Light leaves the closing seam along the bevel's normal.
          vec2 n=normalize(vec2(-.83,.43));
          float d=dot(P,n)-mix(-.62,.85,smoothstep(.02,1.,u));
          float e=smoothstep(.06,.38,u)*(1.-smoothstep(.55,.94,u));
          float peak=exp(-abs(d)*31.);
          float lip=exp(-abs(d-.013)*195.);
          float body=exp(-abs(d+.049)*11.)*smoothstep(-.018,.004,-d);
          float v=e*(.8*peak+.28*body+.54*lip);
          vec2 ray=n/aspect;
          vec2 displaced=uv-ray*.022*v;
          vec2 spectrum=.013*ray*v;
          vec3 glass=vec3(picture(displaced-spectrum).r,picture(displaced-spectrum*.48).g,picture(displaced+spectrum).b);
          glass*=1.-e*.18*body;
          glass+=e*(vec3(.62,.74,.93)*peak+vec3(.97,.93,.72)*lip*.41+vec3(.02,.046,.122)*body);
          gl_FragColor=vec4(glass,1.);
          #include <colorspace_fragment>

      }`
  })
  sheet.add(new T.Mesh(new T.PlaneGeometry(2,2),mat))
  let live=null,memory=null,exposure=-1
  function release(){
    if(!live)return
    live.dispose();memory.dispose()
    live=memory=src.value=held.value=null
    exposure=-1
  }
  function pages(){
    const {width,height}=renderer.domElement
    if(live?.image.width===width&&live.image.height===height)return
    release()
    function page(){
      const t=new T.DataTexture(null,width,height)
      t.isDataTexture=false;t.isFramebufferTexture=true
      t.minFilter=t.magFilter=1006
      t.needsUpdate=true
      renderer.initTexture(t)
      return t
    }
    live=page();memory=page()
  }
  function draw(scene,view,q){
    renderer.render(scene,view)
    const s=q.seconds,v=(q.t-8.47)/.81
    const beat=(a,b,c,d)=>curve(a,b,s)*(1-curve(c,d,s))
    // The account index can wait at 1.56 s. Leave that frame clear.
    const fibre=1.*beat(.836,1.005,1.103,1.314)+.41*beat(3.541,3.624,3.659,3.76)
    const shear=.32*beat(.964,.994,1.042,1.158)+.73*beat(1.62,1.671,1.771,1.924)+
      .72*beat(3.633,3.697,3.767,3.893)+.29*beat(4.116,4.151,4.183,4.261)+
      .42*beat(5.068,5.12,5.147,5.236)
    const text=.73*beat(.798,.991,1.144,1.315)+beat(1.585,1.717,1.812,1.971)+
      .94*beat(3.61,3.731,3.792,3.985)+.18*beat(4.127,4.161,4.193,4.297)
    sweep.value=v>.06&&v<.94?v:0
    energy.value=q.rail?beat(2.15,2.339,3.216,3.445):0
    if(!sweep.value&&energy.value+shear+fibre+text<.003)return
    pages()
    const {width,height}=renderer.domElement
    film.value.set(width,height,s)
    phase.value=s<1.5?curve(.751,1.33,s):s<2?curve(1.557,1.956,s):curve(3.567,3.995,s)
    amount.value.set(fibre,shear,text)
    if(q.rail){rail.value=q.rail;printWindow.value.copy(q.printWindow)}
    // Sample and hold at 12 Hz inside cuts, sharing the first live frame.
    // No extra scene render or GPU readback to the CPU.
    const key=Math.floor(s*12)
    if(shear>.001&&key!==exposure){
      exposure=key
      src.value=held.value=memory
    }else{
      src.value=live;held.value=shear>.001?memory:live
    }
    renderer.copyFramebufferToTexture(src.value)
    if(sweep.value){
      renderer.render(sheet,camera)
      return
    }
    // Keep the background already in the framebuffer. Shade only the
    // projected scan envelope or the data window, with a pixel guard.
    const d=renderer.getPixelRatio()
    let l,r,b,t
    if(energy.value>0){
      const [x,y,dx,dy]=rail.value
      l=(x-.32*dx)*width;r=(x+1.32*dx)*width
      b=(y-1.32*Math.abs(dy)-.11)*height
      t=(y+1.32*Math.abs(dy)+.33)*height
    }else{
      l=.5*width-.478*height;r=width-l
      b=.117*height;t=.964*height
    }
    renderer.setScissor(Math.floor(l/d)-1,Math.floor(b/d)-1,Math.ceil((r-l)/d)+3,Math.ceil((t-b)/d)+3)
    renderer.setScissorTest(true)
    try{renderer.render(sheet,camera)}
    finally{renderer.setScissorTest(false)}
  }
  let pending
  function prepare(){
    pending??=renderer.compileAsync(sheet,camera).catch(()=>{})
    return pending
  }
  function prime(){
    // The first draw happens under the renderer's 4 × 4 scissor.
    pages()
    src.value=live;held.value=memory
    film.value.set(4,4,0)
    renderer.render(sheet,camera)
  }
  return {draw,release,prepare,prime,pages}
}
