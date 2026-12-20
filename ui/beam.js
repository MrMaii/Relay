import * as T from './engine.js'
import {curve,lerp} from './sequence.js'

// The two pilot rays and the write head follow the very same
// local scan equation as the material reveal, including its inclination.
export function scanner(parent){
  const panel=new T.Group()
  parent.add(panel)
  const source=new T.Vector3(),level={value:0},power={value:0},tilt={value:0}
  const flashPower={value:0},fanPower={value:0}
  const uniforms={power,level,source:{value:source},tilt}
  function make(vertexShader,fragmentShader,n=1){
    const mat=new T.ShaderMaterial({transparent:true,depthWrite:false,uniforms,side:T.DoubleSide,vertexShader,fragmentShader})
    mat.forceSinglePass=true
    const ray=new T.Mesh(new T.PlaneGeometry(1,1,n,1),mat)
    ray.renderOrder=21;ray.frustumCulled=false
    panel.add(ray)
    return ray
  }
  const fan=make(`
    uniform float level,tilt;
    uniform vec3 source;
    varying vec2 coord;
    void main(){
      coord=uv;
      float u=(uv.x-.5)*2.59;
      vec3 origin=vec3(u,level-tilt*u,.137);
      vec3 w=mix(origin,source,uv.y);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(w,1.);
    }
  `,`
    uniform float level,tilt,power;
    varying vec2 coord;
    void main(){
      float h=coord.y,s=coord.x;
      float y=level-tilt*((s-.5)*2.59);
      float edge=1.-smoothstep(1.89,1.955,abs(y));
      // Only two collimated guides remain as the head starts to move.
      float outer=exp(-min(s,1.-s)*436.);
      float inner=exp(-abs(abs(s-.5)-.217)*760.);
      float coverage=(.023+.32*outer+.15*inner)*edge*(1.-smoothstep(.39,.983,h));
      vec3 hue=mix(vec3(.19,.46,1.),vec3(1.,.65,.09),smoothstep(.01,.98,s));
      gl_FragColor=vec4(mix(hue,vec3(1.),outer*.74),coverage*power);
      #include <colorspace_fragment>
    }
  `,128)
  fan.material.uniforms={...uniforms,power:fanPower}
  const flash=make(`
    uniform vec3 source;
    uniform float radius;
    varying vec2 coord;
    void main(){
      coord=position.xy;
      vec4 p=modelViewMatrix*vec4(source,1.);
      p.xy+=position.xy*vec2(2.,1.3)*radius;
      gl_Position=projectionMatrix*p;
    }`,`
    uniform float power;
    uniform vec3 tone;
    varying vec2 coord;
    void main(){
      vec2 a=abs(coord);
      float r=length(a*vec2(1.,.65));
      float flare=.64*exp(-r*15.)+1.2*exp(-r*78.)+exp(-a.y*440.-a.x*9.)+.67*exp(-a.x*530.-a.y*22.);
      gl_FragColor=vec4(mix(tone,vec3(1.),smoothstep(.23,1.47,flare)),min(.991,power*flare));
      #include <colorspace_fragment>
    }
  `)
  flash.material.uniforms={...uniforms,power:flashPower,radius:{value:1},tone:{value:new T.Color(1,.59,.01)}}
  const pilots=[new T.Color(.023,.18,.91),new T.Color(1,.43,0)].map(tone=>{
    const tip=flash.clone()
    tip.material=flash.material.clone()
    tip.material.uniforms.tone.value=tone
    tip.material.uniforms.radius.value=.68
    panel.add(tip)
    return tip
  })
  const sheet=make(`
    varying vec2 coord;
    void main(){
      coord=position.xy*vec2(5.,4.8);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(coord,.141,1.);
    }`,`
    varying vec2 coord;
    uniform float level,power,tilt;
    void main(){
      float x=coord.x,y=coord.y,e=abs(x);
      float gap=level-y-tilt*x;
      float d=abs(gap);
      float aa=clamp(fwidth(gap),.001,.029);
      float crossSection=max(e-1.296,abs(y)-1.948);
      crossSection=max(crossSection,max(abs(x+y)-3.02,abs(x-y)-3.18)*.707);
      float card=1.-smoothstep(-.004,.008,crossSection);
      float taper=1.-smoothstep(1.43,2.33,e);
      float core=1.-smoothstep(.002,.005+aa*.54,d);
      float bounce=abs(gap-.026);
      float fine=(1.-smoothstep(.001,.003+aa*.38,bounce))*card;
      float end=exp(-abs(crossSection)*24.);
      float travel=cos(15.2*level+2.8);
      float flare=exp(-abs(travel*1.29-x)*13.);
      float pulse=.35+.65*flare;
      float heat=(.42+.33*pulse+.42*end)*exp(-d*21.);
      float stripe=(1.-smoothstep(.001,.006+aa*.47,abs(gap+.013)));
      float blue=exp(-abs(gap-.046)*49.)*smoothstep(.03,.23,x)*.58;
      float seal=exp(-abs(gap+.05)*27.)*(1.-smoothstep(-.51,.18,x))*.57;
      float sparks=exp(-d*7.)*end*(.3+core);
      float chroma=step(0.,gap);
      vec3 rail=mix(vec3(1.,.55,.006),vec3(.03,.235,1.),chroma);
      vec3 glow=mix(rail,vec3(.86,.955,1.),clamp(.26+heat+sparks,0.,1.));
      vec3 light=mix(glow,vec3(1.),min(1.,core*1.7+.65*flare));
      light=mix(light,vec3(.018,.157,.88),blue);
      light=mix(light,vec3(1.,.64,.005),seal);
      float opacity=card*(1.3*core+.48*heat+.49*stripe+blue*.45+seal*.38)+
                    fine*.53+sparks+flare*card*exp(-d*8.)*.73;
      // Outside the glass, continue as a lithographic hairline with two
      // witness marks rather than lighting an opaque band across the room.
      float railMask=step(1.314,e)*taper;
      float stroke=core*.57;
      float interval=1.-smoothstep(.008,.037,abs(fract((e-1.33)*13.)-.5));
      float tick=interval*step(d,.036);
      float witness=(1.-smoothstep(.002,.009,abs(e-1.375)))*step(d,.085);
      float label=step(1.404,e)*step(e,1.494)*step(d,.018);
      float dotMark=step(.51,fract(e*271.))*step(d,.045)*step(1.50,e)*step(e,1.58);
      float guide=railMask*min(1.,stroke+tick+witness+label+dotMark*.73);
      vec3 dye=mix(vec3(.013,.021,.041),vec3(1.,.695,0.),label);
      vec3 tint=mix(light,dye,step(.02,guide));
      gl_FragColor=vec4(tint,clamp(opacity+guide,0.,1.)*power);
      #include <colorspace_fragment>
    }
  `)
  const first=new T.Vector3(),last=new T.Vector3(),rail=new Float32Array(4),bounds=new T.Vector3()
  function project(q,camera){
    if(q.seconds<2.12||q.seconds>3.46)return
    // Carry both ends of the live scan and the top of the glass to the optical pass.
    const endpoint=(p,x)=>p.set(x,level.value-tilt.value*x,.141).applyMatrix4(panel.matrixWorld).project(camera)
    endpoint(first,-1.295);endpoint(last,1.295)
    rail[0]=.5+.5*first.x;rail[1]=.5+.5*first.y
    rail[2]=(last.x-first.x)*.5;rail[3]=(last.y-first.y)*.5
    q.rail=rail
    const top=x=>.5+.5*first.set(x,1.97,.141).applyMatrix4(panel.matrixWorld).project(camera).y
    q.printWindow=bounds.set(level.value,top(-1.295),top(1.295))
  }
  function frame(q,z,write){
    const {t,seconds:s}=q
    panel.visible=t<1.77||s>1.819&&s<3.53
    if(!panel.visible)return
    panel.position.z=z
    const early=t<1.77
    level.value=early?lerp(-2.06,1.99,curve(.065,1.72,t)):Math.max(-1.91,4.*(write-.5))
    tilt.value=early?0:.26
    power.value=early?curve(.0,.23,t)*(1-curve(1.28,1.739,t)):curve(2.107,2.282,s)*(1-curve(3.248,3.467,s))
    source.set(...q.emitter)
    source.z-=z
    pilots.forEach((tip,i)=>{
      const ray=q.pilots[i]
      tip.visible=!!ray
      if(!ray)return
      tip.material.uniforms.source.value.set(ray.X,ray.Y,ray.Z-z+.029)
      tip.material.uniforms.power.value=ray.power*1.79*(.74+.26*ray.bar)
    })
    flashPower.value=curve(1.819,2.066,s)*(1-curve(2.244,2.669,s))*(1+.52*Math.exp(-(((s-2.09)/.091)**2)))
    fanPower.value=power.value*(1-curve(2.208,2.685,s))
    fan.visible=!early&&fanPower.value>.001
    flash.visible=!early&&flashPower.value>.001
    sheet.visible=early||s>2.10
  }
  return {frame,project}
}
