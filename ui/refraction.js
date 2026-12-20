import * as T from './engine.js'

// Capture only what is physically behind the optical layer. Avoid sampling
// the target while it is attached, even for a material whose draw is culled.
const image={value:null}
const enable={value:0}
export {image as sceneColor,enable as sceneReady}
export function opticalPass(renderer,playing,restDensity){
  function makeTarget(){
    const rt=new T.WebGLRenderTarget(1,1,{depthBuffer:true})
    rt.texture.colorSpace=T.SRGBColorSpace
    rt.texture.generateMipmaps=true
    rt.texture.minFilter=1008
    return rt
  }
  // Keep the two backing stores alive across the last camera move. A resize
  // of a single sRGB target would discard its depth and mip chain on the cut.
  const film=makeTarget(),home=makeTarget()
  const disabled=[]
  return (scene,camera,active,compile=false)=>{
    image.value=null;enable.value=0
    if(!active)return
    scene.traverseVisible(o=>{if(o.userData.lensSurface)disabled.push(o)})
    if(!disabled.length)return
    for(const obj of disabled)obj.visible=false
    let {width:w,height:h}=renderer.domElement
    const rt=playing()?film:home
    const ratio=playing()?Math.min(.82,954/w):Math.min(1,1920/w)
    if(playing()&&compile==='queue'){
      const d=restDensity(innerWidth,innerHeight)
      const W=Math.floor(innerWidth*d),H=Math.floor(innerHeight*d),scale=Math.min(1,1920/W)
      home.setSize(Math.ceil(W*scale),Math.ceil(H*scale))
      renderer.initRenderTarget(home)
    }
    rt.setSize(Math.ceil(w*ratio),Math.ceil(h*ratio))
    const previous=renderer.getRenderTarget()
    renderer.setRenderTarget(rt)
    try{
      if(compile==='queue')return renderer.compile(scene,camera)
      if(compile)return renderer.compileAsync(scene,camera)
      renderer.render(scene,camera)
    }
    finally{
      renderer.setRenderTarget(previous)
      for(const obj of disabled)obj.visible=true
      disabled.length=0
    }
    image.value=rt.texture;enable.value=1
  }
}
// The same vector path generates the extrusion and a smooth distance field
// for its optical polish. Shared vertices prevent seams between triangulated faces.
const channels=new Map()
export function contour(name,paths){
  if(channels.has(name))return
  const page=document.createElement('canvas')
  page.width=page.height=1024
  const c=page.getContext('2d')
  c.translate(512,512);c.scale(400,-400)
  c.fillStyle='white';c.fillRect(-1.28,-1.28,2.56,2.56)
  c.lineJoin='round';c.beginPath()
  for(const path of paths){
    c.moveTo(...path[0]);for(const [x,y] of path)c.lineTo(x,y)
    c.closePath()
  }
  for(let i=64;i;i--){
    c.lineWidth=2*i/400
    c.strokeStyle='rgb('+Math.round((i-1)*255/64)+' 0 0)'
    c.stroke()
  }
  const t=new T.CanvasTexture(page)
  t.anisotropy=4
  channels.set(name,t)
}
export function bend(s,role){
  if(!role)return
  s.uniforms.paneBuffer=image
  s.uniforms.paneEnabled=enable
  const isCard=role==='panel',isSymbol=role==='claude'||role==='codex'
  const isGold=role==='amber'
  const edge=channels.get(role)||channels.get('relay')
  s.uniforms.cutField={value:edge}
  s.vertexShader='varying float vPaneScale;\n'+s.vertexShader.replace('#include <project_vertex>',`
    vPaneScale=length(modelViewMatrix[0].xyz);
    #include <project_vertex>
  `)
  s.fragmentShader=`
    uniform sampler2D paneBuffer,cutField;\n    varying float vPaneScale;
    #ifndef USE_TRANSMISSION
    uniform mat4 projectionMatrix;
    #endif
    uniform float paneEnabled;
    vec2 projectLens(vec3 p,mat4 lensView){
      vec4 clip=lensView*vec4(p,1.);
      return .5+.5*clip.xy/clip.w;
    }
    vec3 dispersed(vec2 p,vec2 delta,float lod){
      vec2 end=clamp(p,vec2(.002),vec2(.998));
      vec3 beam=vec3(0.);
      if(lod>2.51){
        // Rotate a nine-band spectral sample across a small optical aperture.
        // The base LOD stays fine enough to resolve the diagonal stems.
        vec3 total=vec3(0.),weight=vec3(0.);
        float size=1./float(textureSize(paneBuffer,0).y);
        float blur=.0034+.0014*(lod-4.);
        for(int j=0;j<27;j++){
          float x=float(j/3)/4.-1.;
          float a=float(j)*2.399963;
          vec2 tap=vec2(cos(a),sin(a))*vec2(.64,1.)*blur*(.7+.19*float(j%3));
          vec3 v=(x-vec3(-.37,-.19,.78))/vec3(.49,.57,.39);
          vec3 response=exp(-v*v);
          vec3 sampleRGB=textureLod(paneBuffer,end+x*delta+tap,log2(.0036/size)).rgb;
          total+=response*sqrt(max(sampleRGB,vec3(.0)));
          weight+=response;
        }
        beam=total/weight;
        beam*=beam;
      }else{
      beam.r=textureLod(paneBuffer,end-delta*.73,lod+.16).r;
      beam.g=textureLod(paneBuffer,end-delta*.43,lod).g;
      beam.b=textureLod(paneBuffer,end+delta*.92,lod+.36).b;
      }
      return beam;
    }
    vec3 splitSpec(float t,float a){
      vec3 col=(vec3(t)+vec3(-.78,-.42,1.)*a)/a;
      return exp(-col*col);
    }
  `+s.fragmentShader
  const distance=isCard?`
      vec2 b0=vec2(1.297,1.964)-abs(vStone.xy);
      float margin=min(b0.x,b0.y);
      margin=min(margin,(3.035-abs(vStone.x+vStone.y))*.7071);
      margin=min(margin,(3.205-abs(vStone.x-vStone.y))*.7071);
    `:`
      float margin=texture2D(cutField,vStone.xy/2.56+.5).r*.16;
    `
  s.fragmentShader=s.fragmentShader.replace('#include <opaque_fragment>',`
    {
      `+distance+`
      const bool card=`+(isCard?'true':'false')+`;
      const bool symbol=`+(isSymbol?'true':'false')+`;
      const bool amber=`+(isGold?'true':'false')+`;
      float m=max(0.,margin);
      float f=abs(dot(normalize(vCut),vec3(0.,0.,1.)));
      vec2 inward=normalize(vec2(dFdx(margin),dFdy(margin))+vec2(.0000001));
      if(!card&&!symbol){
        // Derivatives of the signed distance vanish on a straight side wall.
        // Use its geometric normal there so highlights cannot flicker by quad.
        vec2 side=-normalize(normal.xy+vec2(1.e-6));
        inward=mix(side,inward,smoothstep(.52,.997,f));
      }
      float lensWidth=card?.117:symbol?.059:.057;
      float a0=1.-smoothstep(0.,lensWidth,m);
      float a1=exp(-m/(lensWidth*1.51));
      float aa=max(fwidth(margin)*.78,.0014);
      float border=max(a0,1.-smoothstep(.9,.995,f));
      vec3 nFacet=normalize(normal-vec3(inward,0.)*(.48*a0+.122*a1));
      vec3 dir=-normalize(vViewPosition);
      float viewDot=clamp(dot(nFacet,-dir),0.,1.);
      vec3 rdir=refract(dir,nFacet,.662);
      vec2 center=projectLens(-vViewPosition,projectionMatrix);
      float path=card?.125:symbol?.19:.295;
      vec2 hit=projectLens(-vViewPosition+rdir*path,projectionMatrix);
      vec2 shift=hit-center;
      vec2 windowSlope=normalize(vec2(.64,.77));
      vec2 warp=shift+inward*vec2(.625,1.)*(card?.012:symbol?.01:.032)*a0;
      if(card)warp*=.28+1.7*a0;
      if(symbol){
        vec2 pixel=1./vec2(textureSize(paneBuffer,0));
        float scale=clamp(1./(length(dFdx(vStone.xy))+.00001),22.,530.);
        vec2 unit=pixel*scale;
        float tilt=dot(vStone.xy,vec2(.68,.42))+.36*R.x-.24*R.y;
        vec2 advance=vec2(.023,-.006)+windowSlope*(.015+.014*smoothstep(-.06,.1,tilt));
        warp=shift*.91+unit*(advance+.026*R.xy-.063*a0*inward-vStone.xy*.018);
      }
      // Project a millimetre of glass in UV space. Independent of buffer
      // resolution, display scale and the mip-chain's maximum size.
      vec2 unitGain=.5*vPaneScale*vec2(projectionMatrix[0][0],projectionMatrix[1][1])/max(.0001,vViewPosition.z);
      if(!card&&!symbol){
        vec2 offset=vec2(.007,-.009)+R.xy*.037-vStone.xy*.038+.085*a0*inward;
        warp=shift*.33+unitGain*offset;
      }
      vec2 spec=warp*(card?.48:.211)+vec2(.58,1.)*inward*(.00025+.0054*a0);
      if(!card&&!symbol){
        spec=warp*.287+unitGain*(vec2(.032,-.013)+inward*.021*a0);
      }
      if(symbol)spec=warp*.442+vec2(.00278,-.00051)+inward*a0*.00141;
      float blur=card?.28:symbol?1.565:4.245;
      vec3 initial=dispersed(center+warp,spec,blur+border*(symbol?.77:1.36));
      vec3 secondary=dispersed(center-warp*1.17-inward*.022,-spec*1.72,blur+.44);
      vec3 backlight=mix(initial,secondary,.69*border+.055*a1);
      vec3 tint=card?vec3(.994,.999,1.):symbol?vec3(.915,.955,1.):amber?vec3(1.,.924,.763):vec3(.925,.978,1.);
      float Fres=.035+.965*pow(1.-viewDot,5.);
      float ramp=dot(vStone.xy,vec2(.47,.21))+R.x*.78-R.y*.22;
      float whiteBand=smoothstep(.106,.116,ramp)*(1.-smoothstep(.116,.406,ramp));
      float slit=exp(-abs(ramp-.119)*266.);
      float brightEdge=exp(-abs(ramp+.504)*103.);
      float innerBand=exp(-abs(ramp+.45)*11.);
      float polar=dot(inward,vec2(-.524,.852));
      float incidenceShift=dot(R.xy,vec2(.3,.77));
      float offset=clamp(.49+.46*polar+.27*incidenceShift,.04,.96);
      float cut=m/lensWidth;
      float dark=(1.-smoothstep(.0,aa*1.7+.00094,abs(m-lensWidth*(.23+.135*offset))));
      float sheen=1.-smoothstep(.0,aa*1.46+.00063,abs(m-lensWidth*(.047+.018*offset)));
      float reflection=exp(-abs(cut-.72+.41*offset)*13.);
      float ink=pow(1.-offset,1.6);
      vec3 glaze=tint*backlight;
      if(!card&&!symbol){
        glaze=mix(initial,secondary,.06+.46*a0);
        glaze*=1.-.218*a1;
        glaze*=tint;
      }
      if(card){
        // Preserve density of the printed veil while transmitting the clear
        // margin and the index plates seen when the front glass separates.
        float veil=1.-smoothstep(.23,.65,dot(glaze,vec3(.21,.72,.07)));
        glaze=mix(glaze,pow(max(glaze,vec3(.001)),vec3(1.32)),veil*.86);
        glaze*=vec3(.958,.975,.993);
      }
      glaze=mix(glaze,outgoingLight,symbol?.065:card?.0006:.04);
      if(symbol){
        float darkRim=exp(-cut*1.66);
        vec3 pane=mix(initial,secondary,.02+.158*border);
        float blue=max(0.,pane.b-pane.r);
        pane.rg*=1.-blue*vec2(.87,.62);
        pane.b+=.21*blue+.72*max(0.,pane.r-pane.b);
        float violet=max(0.,min(pane.r,pane.b)-pane.g);
        pane.r-=.68*violet;
        pane.g+=.64*violet;
        glaze=tint*pow(max(pane,vec3(0.)),vec3(1.32,1.234,1.136));
        glaze*=1.-.18*darkRim;
        float strip=dot(vStone.xy,vec2(.67,.27))+.39*R.x-.25*R.y;
        float gradient=smoothstep(-.38,.019,strip)*(1.-smoothstep(.016,.038,strip));
        glaze*=1.-gradient*vec3(.195,.148,.084);
        float sideLight=smoothstep(.27,.284,strip)*(1.-smoothstep(.282,.54,strip));
        glaze*=1.-sideLight*vec3(.24,.19,.12);
        float curtain=dot(vStone.xy,vec2(.23,-.73))+.62*R.y+.33*R.x;
        float horizon=smoothstep(.345,.353,curtain)*(1.-smoothstep(.351,.554,curtain));
        glaze*=1.-horizon*vec3(.26,.22,.16);
        glaze+=vec3(.142,.25,.39)*exp(-abs(strip-.023)*74.)+.088*vec3(.12,.3,.76)*a1;
        glaze+=vec3(.031,.116,.95)*(.118+.202*Fres)*a0;
      }
      if(card){
        float lensRim=smoothstep(.73,1.,1.-cut*.21);
        float tilt=dot(R.xy,vec2(.6,-.31));
        vec3 flare=splitSpec(cut-.61-.23*tilt,.162);
        float focus=exp(-pow(abs(vStone.y*.85+vStone.x+tilt)*1.83,2.));
        glaze+=.24*flare*focus;
        glaze*=1.-.372*lensRim*(1.-offset)*focus;
      }
      glaze*=1.-.11*innerBand-.108*whiteBand;
      glaze+=vec3(.9,.97,1.)*(.086*whiteBand+.173*slit+.205*brightEdge+.07*innerBand)*(symbol?.29:card?.29:.41);
      glaze+=Fres*vec3(.074,.105,.14)*(card?.4:1.);
      if(card){
        float pane=dot(vStone.xy,vec2(.84,-.39))+.63*R.x+.26*R.y;
        float longBox=smoothstep(.21,.235,pane)*(1.-smoothstep(.235,.96,pane));
        float line=exp(-abs(pane-.23)*157.);
        float diamond=exp(-abs(pane+1.23)*8.);
        glaze+=(vec3(.043,.049,.064)*longBox+.048*line)*(.16+.84*smoothstep(-1.1,1.38,vStone.y));
        glaze+=.16*splitSpec(pane+1.27,.024)*diamond*smoothstep(.06,1.65,vStone.y);
        glaze+=vec3(.018,.037,.104)*diamond*diamond;
      }
      glaze=mix(glaze,vec3(.028,.053,.084),clamp(.49*ink*a0+.45*dark+.36*border*(1.-f),0.,.89));
      vec3 rayColor=.31*splitSpec(cut-.68+.23*offset,.13);
      vec3 dispersion=.34*splitSpec(cut-.24+.19*offset,.086);
      glaze+=(offset*(rayColor+dispersion)+vec3(.67,.81,.99)*(.74*sheen+reflection*.34*offset))*(symbol?.64:1.);
      glaze+=.019*splitSpec(ramp+.504,.024);
      if(!symbol&&!card){
        float pearl=pow(max(0.,initial.b-initial.r),.9);
        glaze.b+=.43*pearl;
        glaze.rg*=1.-pearl*.36;
        glaze.g+=.061*pearl;
        if(!amber)glaze.b+=max(0.,glaze.r-glaze.b)*.67;
        if(amber){
          float gold=smoothstep(.013,.3,glaze.r-glaze.b);
          glaze+=gold*vec3(.052,.095,-.105);
          glaze.g+=.029*sin(6.*ramp);
        }
        glaze+=vec3(.006,.014,.072)*a1;
        float axis=dot(vStone.xy,vec2(.23,-.54))+.204*R.y+.35*R.x;
        float veil=smoothstep(-.35,.04,axis)*(1.-smoothstep(.033,.055,axis));
        glaze*=1.-vec3(.163,.078,.045)*veil;
        glaze+=vec3(.064,.084,.128)*exp(-abs(axis-.045)*115.);
      }
      float rimGlare=pow(max(0.,cos(16.*ramp+polar*3.)),7.);
      glaze+=border*(.138+.41*rimGlare)*vec3(1.)*offset*offset;
      glaze=mix(glaze,outgoingLight,clamp(1.-f,0.,1.)*(symbol?.22:.56));
      if(!card&&!symbol){
        float depth=clamp((vStone.z+.019)/.178,0.,1.);
        float glow=exp(-abs(depth-.23)*10.);
        vec3 wall=mix(vec3(.042,.078,.134),vec3(.563,.698,.868),.27+.21*R.y+.16*R.x);
        wall*=.64+.33*smoothstep(.1,.64,depth);
        wall+=vec3(.035,.061,.198)*glow+.093*initial;
        wall*=1.-.55*exp(-abs(depth-.11)*36.);
        wall+=.33*vec3(.88,.95,1.)*smoothstep(.785,.89,depth);
        glaze=mix(wall,glaze,smoothstep(.08,.79,f));
      }
      outgoingLight=mix(outgoingLight,glaze,paneEnabled);
      diffuseColor.a=mix(diffuseColor.a,card?1.:.984,paneEnabled);
    }
    #include <opaque_fragment>
  `)
}
