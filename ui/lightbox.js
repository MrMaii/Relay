import * as T from './engine.js'
import {curve,release} from './sequence.js'

// Project light onto a single grey sweep behind the pass. This is drawn into
// the refraction buffer, so the glass bends the seams and the moving caustic.
export function lightbox(parent,bg,texture){
  const stageOffset=new T.Vector3(),pose=new T.Vector3(),energy=new T.Vector3()
  const paper=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    uniforms:{clean:{value:0},studio:{value:bg},stageOffset:{value:stageOffset},pose:{value:pose},energy:{value:energy}},
    depthWrite:false,depthTest:false,
    vertexShader:`varying vec2 st;
    void main(){st=uv;gl_Position=vec4(position.xy,.9999,1.);}`,
    fragmentShader:`
      varying vec2 st;
      uniform sampler2D studio;uniform float clean;

      uniform vec3 stageOffset,pose,energy;
      float bell(float a){return exp(-a*a);}
      vec3 spectrum(float d,float spread){
        vec3 s=(vec3(d)+vec3(-1.,0.,1.)*spread)/(spread*.87);
        return exp(-s*s);
      }
      float cutBox(vec2 p,vec2 size){
        vec2 b=abs(p)-size;
        return max(max(b.x,b.y),(b.x+b.y+.031)*.707);
      }
      void main(){
        vec2 p=(st-.5)*vec2(stageOffset.x,1.);
        vec3 base=texture2D(studio,st).rgb;
        vec2 local=p-stageOffset.yz;
        float d=dot(p,vec2(.879,-.479))-.08*pose.x;
        float zone=dot(p,vec2(.81,.586))+.05*pose.x;
        float soft=bell((d+.345)*5.);
        vec3 col=base*.92+vec3(.068,.052,.029);
        col*=.945+.107*smoothstep(-.31,.31,d);
        col*=1.-.25*bell((d-.25)*7.)-.14*soft;
        col+=.19*bell((d+.11)*15.)+.075*bell((d-.66)*6.);
        col+=.035*smoothstep(.073,.074,d)-.055*smoothstep(.078,.08,d);
        col+=vec3(.098,.11,.121)*smoothstep(.312,.354,d)*(1.-smoothstep(.378,.54,d));
        col*=1.-.052*smoothstep(-.54,-.535,zone)*(1.-smoothstep(-.505,-.31,zone));
        float beam=d+.013-.088*pose.z;
        col+=spectrum(beam,.011)*.088*bell((p.y+.22)*6.);
        col+=spectrum(beam+.018,.004)*.125*bell((p.y+.22)*9.);
        // The scan darkens the lightbox behind the beam, never the ink.
        col*=1.-.82*energy.x*bell((p.y-.23)*3.25)*bell((p.x-.24)*1.04);
        float phi=pose.x;
        vec2 a=vec2(cos(phi),sin(phi));
        vec2 b=vec2(-a.y,a.x);
        vec2 q=vec2(dot(local,a),dot(local,b));
        vec2 wh=vec2(.187+pose.z*.19,.269-pose.z*.07);
        vec2 spot=q+vec2(.032,.066);
        float cut=cutBox(spot,wh);
        float inside=1.-smoothstep(-.095,.104,cut);
        float shadow=1.-smoothstep(-.19,.144,cut);
        float v=pose.y;
        float pool=(.33*shadow+.029*inside+.134*bell(cut*20.));
        col*=1.-pool*v*vec3(1.05,1.,.88);
        float line=cutBox(spot+vec2(.009,.035),wh*1.03);
        float caustic=bell((spot.x+.148)*13.)*bell((spot.y+.251)*9.)+.55*bell((spot.y-.207)*15.)*bell((spot.x-.173)*9.);
        vec3 collimated=vec3(.29,.36,.46)*bell(line*44.)+vec3(.41,.53,.64)*bell(line*140.);
        col+=v*caustic*(collimated*.71+.44*spectrum(line-.006,.006)+.173*spectrum(line+.006,.012));
        col+=v*spectrum(line-.024,.0021)*.15*bell((spot.x+.15)*16.)*bell((spot.y+.18)*12.);
        // A broad travelling stripe breaks up the sharp caustic.
        col+=v*vec3(.17,.20,.24)*bell((dot(spot,vec2(.83,.35))+.18)*41.)*shadow;
        col*=1.-.21*v*bell((local.y+.346)*36.)*bell(local.x*4.2);
        float wave=length(local*vec2(1.,1.13));
        col+=energy.y*vec3(.74,.87,.98)*bell((wave-.22)*7.);
        col+=energy.z*vec3(1.,.84,.45)*bell(local.y*12.+.43)*bell(local.x*1.43);
        float fibre=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))-.5;
        vec3 matte=vec3(.912,.908,.897)-.031*dot(p,p)-.032*bell((p.y+.476)*21.);
        col=mix(col,matte,clean)+.013*fibre;
        gl_FragColor=vec4(max(col,vec3(.013)),1.);
        #include <colorspace_fragment>
      }`
  }))
  paper.frustumCulled=false;paper.renderOrder=-100
  parent.add(paper)
  const pulse=(t,c,w)=>Math.exp(-(((t-c)/w)**2))
  return {
    frame(q,w,h){
      const {t,burst,seal,land}=q
      paper.visible=q.seconds<5.665
      paper.material.uniforms.clean.value=.165*q.optical
      stageOffset.set(w/h,-.033*(w/h)*land,.047-.02*land)
      const mark=curve(.839,1.317,q.seconds)*(1-curve(1.54,2.16,q.seconds))
      pose.set(.21+.09*q.split-.29*curve(4.61,6.78,t)-.29*burst+.07*seal,
         .13*mark+.927*curve(4.63,5.65,t)*(1-land),burst*(1-seal))
      energy.set(.46*pulse(t,.89,.69)+.29*pulse(t,4.79,.61)+.17*pulse(t,4.235,.41),pulse(t,7.22,.091)+.48*pulse(t,8.849,.065),0.+.55*pulse(t,8.894,.097))
    },
    clear(){paper.visible=false}
  }
}
