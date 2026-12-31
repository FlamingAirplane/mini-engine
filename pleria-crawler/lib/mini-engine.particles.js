/* Mini Engine. Visual effects, uses the three.js of mini-engine.runtime.js. */
globalThis.__miniEngineParticles = () => {
var part=(()=>{var v=Object.defineProperty;var R=Object.getOwnPropertyDescriptor;var G=Object.getOwnPropertyNames;var _=Object.prototype.hasOwnProperty;var D=(s,e)=>{for(var a in e)v(s,a,{get:e[a],enumerable:!0})},N=(s,e,a,i)=>{if(e&&typeof e=="object"||typeof e=="function")for(let n of G(e))!_.call(s,n)&&n!==a&&v(s,n,{get:()=>e[n],enumerable:!(i=R(e,n))||i.enumerable});return s};var L=s=>N(v({},"__esModule",{value:!0}),s);var q={};D(q,{createParticles:()=>I});var r=globalThis.__miniEngineThree,b=r.AdditiveBlending,Q=r.Box3,m=r.BufferAttribute,C=r.BufferGeometry,K=r.Camera,Y=r.CanvasTexture,J=r.ClampToEdgeWrapping,d=r.Color,Z=r.CubeCamera,$=r.Data3DTexture,ee=r.DataTexture,te=r.DepthTexture,ie=r.DoubleSide,ae=r.EquirectangularReflectionMapping,oe=r.FloatType,re=r.FogExp2,se=r.Frustum,ne=r.HalfFloatType,le=r.HemisphereLight,ue=r.LightProbe,ce=r.LinearFilter,fe=r.Matrix4,M=r.Mesh,he=r.MeshBasicMaterial,de=r.MeshPhysicalMaterial,pe=r.MeshStandardMaterial,me=r.NearestFilter,ge=r.NoBlending,ve=r.NoToneMapping,z=r.NormalBlending,ye=r.PMREMGenerator,we=r.PlaneGeometry,Se=r.Scene,B=r.ShaderMaterial,T=r.Sphere,xe=r.Vector2,y=r.Vector3,be=r.VideoTexture,Ce=r.WebGLCubeRenderTarget,Me=r.WebGLRenderTarget;var p=Object.freeze({fire:{count:60,life:1,area:[.2,.03,.2],rise:.9,spread:.12,radial:0,gravity:-.5,wobble:.05,size:[.38,.08],tall:1.25,glow:!0,opacity:.8,colors:["#ffc34d","#ff3300"],down:0},smoke:{count:40,life:4,area:[.15,.05,.15],rise:.55,spread:.2,radial:0,gravity:-.02,wobble:.15,size:[.3,1.2],tall:1,glow:!1,opacity:.35,colors:["#55565a","#a6a8ad"],down:0},sparks:{count:50,life:.9,area:[.03,.03,.03],rise:2.4,spread:1.4,radial:0,gravity:6,wobble:0,size:[.06,.02],tall:1,glow:!0,opacity:1,colors:["#fff0b0","#ff7a1a"],down:0},rain:{count:400,life:.75,area:[3,.3,3],rise:0,spread:0,radial:0,gravity:0,wobble:0,size:[.018,.018],tall:18,glow:!1,opacity:.55,colors:["#b8cdea","#b8cdea"],down:8},dust:{count:80,life:8,area:[1.5,1,1.5],rise:.02,spread:.06,radial:0,gravity:0,wobble:.2,size:[.025,.025],tall:1,glow:!0,opacity:.55,colors:["#fff0c8","#fff0c8"],down:0},steam:{count:30,life:2,area:[.08,.02,.08],rise:.6,spread:.12,radial:0,gravity:-.1,wobble:.08,size:[.1,.45],tall:1,glow:!1,opacity:.32,colors:["#e6ecf0","#ffffff"],down:0},burst:{count:60,life:1.2,area:[.05,.05,.05],rise:0,spread:0,radial:3,gravity:4,wobble:0,size:[.13,.03],tall:1,glow:!0,opacity:1,colors:["#ffe27a","#ff4d6d"],down:0}}),W=800,A=Object.freeze({high:3e3,medium:1500,low:1500}),O=Object.freeze({high:1,medium:.7,low:.4}),g=Object.freeze({high:.25,medium:.2,low:.15});function w(s,e=1){return Math.min(W,Math.max(1,Math.round(p[s].count*e)))}function F(s,e="high"){let a=O[e]??1,i=s.map(o=>o*a),n=i.reduce((o,l)=>o+l,0),t=Math.min(1,(A[e]??A.high)/(n||1));return i.map(o=>Math.max(1,Math.floor(o*t)))}function E(s,e,a){let i=p[s],n=i.life,t=(Math.abs(i.rise)+i.spread+i.radial+i.down)*n+.5*Math.abs(i.gravity)*n*n+i.wobble;return Math.hypot(...i.area.map((o,l)=>o*Math.abs(a[l])))+t+Math.max(...i.size)*e*i.tall}var h=1e4,S=.37,H=1,U=`
#include <common>
#include <fog_pars_vertex>
attribute vec4 seed;
uniform float uPhase, uCycle, uLife, uSpan, uSinceStart, uSinceStop, uBurst, uHide, uScale, uCap;
uniform float uRise, uSpread, uRadial, uGravity, uWobble, uTall, uDown, uOpacity;
uniform vec2 uSize;
uniform vec3 uArea, uColorA, uColorB;
varying vec2 vAt;
varying vec4 vColor;
float rnd(float k) { return fract(sin(dot(vec2(k, seed.w * 91.7 + uCycleSeed), vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float p = uPhase + seed.x;
  float age = fract(p);
  uCycleSeed = mod(uCycle + floor(p), 64.0);
  float ago = age * uLife;
  float alive = step(ago, uSinceStart) * step(uSinceStop, ago);
  if (uBurst > 0.5) {
    age = uSinceStart / (uLife * (0.65 + 0.35 * seed.x));
    alive = step(age, 0.999);
    uCycleSeed = uCycle;
  }
  alive *= 1.0 - uHide;
  float t = age * uSpan;
  vec3 local = (vec3(rnd(seed.x), rnd(seed.y), rnd(seed.z)) * 2.0 - 1.0) * uArea;
  vec3 ax = normalize(modelMatrix[0].xyz), ay = normalize(modelMatrix[1].xyz), az = normalize(modelMatrix[2].xyz);
  vec3 side = vec3(rnd(seed.y + 1.0) * 2.0 - 1.0, 0.0, rnd(seed.z + 2.0) * 2.0 - 1.0) * uSpread;
  float up = uRise * (0.7 + 0.6 * rnd(seed.x + 3.0));
  float turn = rnd(seed.y + 4.0) * 6.2831853, lift = rnd(seed.z + 5.0) * 2.0 - 1.0;
  vec3 out3 = vec3(sqrt(1.0 - lift * lift) * cos(turn), lift, sqrt(1.0 - lift * lift) * sin(turn)) * uRadial * (0.35 + 0.65 * rnd(seed.x + 6.0));
  vec3 move = (side + out3 + vec3(0.0, up, 0.0)) * t;
  move.x += sin(t * 2.3 + seed.y * 6.2831853) * uWobble;
  move.z += cos(t * 1.7 + seed.z * 6.2831853) * uWobble;
  vec3 world = (modelMatrix * vec4(local, 1.0)).xyz + ax * move.x + ay * move.y + az * move.z;
  world.y -= 0.5 * uGravity * t * t + uDown * t;
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  float size = mix(uSize.x, uSize.y, age) * uScale * (0.7 + 0.6 * rnd(seed.z + 7.0));
  float depth = max(0.05, -mvPosition.z);
  float onScreen = 0.5 * size * uTall * projectionMatrix[1][1] / depth;
  // Close up, a particle is capped in size and some are left out, so a near effect does not slow the phone.
  float fit = min(1.0, uCap / max(onScreen, 0.0001));
  size *= fit * alive * step(rnd(seed.x + 8.0), max(0.35, fit));
  mvPosition.xy += position.xy * vec2(size, size * uTall) * 0.5;
  vAt = position.xy;
  float fade = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.6, 1.0, age));
  if (uBurst > 0.5) fade = 1.0 - smoothstep(0.5, 1.0, age);
  vColor = vec4(mix(uColorA, uColorB, age), uOpacity * fade * smoothstep(0.15, 0.7, depth));
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`.replace("float rnd(",`float uCycleSeed;
float rnd(`),V=`
#include <common>
#include <fog_pars_fragment>
uniform float uTall, uGlow;
varying vec2 vAt;
varying vec4 vColor;
void main() {
  float soft = uTall > 4.0 ? (1.0 - abs(vAt.x)) * (1.0 - vAt.y * vAt.y) : max(0.0, 1.0 - dot(vAt, vAt));
  gl_FragColor = vec4(vColor.rgb, vColor.a * soft);
  if (gl_FragColor.a < 0.004) discard;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float far = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float far = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    // Fog hides a glowing particle and tints a covering one.
    gl_FragColor.a *= 1.0 - far * uGlow;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, far * (1.0 - uGlow));
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;function j(s){let e=new Float32Array(s*12),a=new Float32Array(s*16),i=new Uint16Array(s*6),n=12345,t=()=>(n=n*16807%2147483647)/2147483647;for(let l=0;l<s;l++){e.set([-1,-1,0,1,-1,0,1,1,0,-1,1,0],l*12);let f=[l*.6180339887%1,t(),t(),t()];for(let c=0;c<4;c++)a.set(f,l*16+c*4);let u=l*4;i.set([u,u+1,u+2,u,u+2,u+3],l*6)}let o=new C;return o.setAttribute("position",new m(e,3)),o.setAttribute("seed",new m(a,4)),o.setIndex(new m(i,1)),o.boundingSphere=new T(new y,1),o}function k(s){let e=p[s.effect],a=s.color?new d(s.color):null,i=a?e.glow?a.clone().lerp(new d("#ffffff"),.45):a:new d(e.colors[0]),n=a??new d(e.colors[1]),t=l=>({value:l}),o=s.speed??1;return new B({vertexShader:U,fragmentShader:V,transparent:!0,depthWrite:!1,fog:!0,blending:e.glow?b:z,uniforms:{uPhase:t(S),uCycle:t(0),uLife:t(e.life/o),uSpan:t(e.life),uSinceStart:t(h),uSinceStop:t(-1),uBurst:t(0),uHide:t(0),uScale:t(s.size??1),uCap:t(g.high),uRise:t(e.rise),uSpread:t(e.spread),uRadial:t(e.radial),uGravity:t(e.gravity),uWobble:t(e.wobble),uTall:t(e.tall),uDown:t(e.down),uOpacity:t(e.opacity),uGlow:t(e.glow?1:0),uSize:t(e.size),uArea:t(new y(...e.area)),uColorA:t(i),uColorB:t(n),fogColor:t(new d),fogNear:t(1),fogFar:t(2),fogDensity:t(0)}})}function P(s,e,a){let i=new M(j(e),k(s));return i.material.uniforms.uBurst.value=a?1:0,i.miniEngine=H,i.raycast=()=>{},i.matrixAutoUpdate=!1,i.matrixWorldAutoUpdate=!1,i.onBeforeRender=(n,t,o)=>{let l=o.parent?.isCubeCamera?1:0;i.material.uniforms.uHide.value!==l&&(i.material.uniforms.uHide.value=l,i.material.uniformsNeedUpdate=!0)},i}var x=class{constructor(e,a,i){this.host=e,this.spec=a,this.effect=p[a.effect],this.wanted=w(a.effect,a.amount),this.matrixWorld=i,this.life=this.effect.life/(a.speed??1),this.meshes=[],this.loop=a.effect==="burst"?null:this.add(!1),this.puff=a.effect==="burst"?this.add(!0):null,this.drawn=this.wanted,this.phase=S,this.cycle=0,this.sinceStart=h,this.sinceStop=-1,this.sinceBurst=h}add(e){let a=P(this.spec,e?Math.min(this.wanted,w("burst",this.spec.amount)):this.wanted,e);return a.matrixWorld=this.matrixWorld,this.meshes.push(a),this.parent?.add(a),a}attach(e){this.parent=e;for(let a of this.meshes)e.add(a);this.place()}place(){let e=this.matrixWorld.elements,a=[Math.hypot(e[0],e[1],e[2]),Math.hypot(e[4],e[5],e[6]),Math.hypot(e[8],e[9],e[10])],i=Math.max(...a)||1,n=E(this.spec.effect,this.spec.size??1,a)/i;for(let t of this.meshes)t.geometry.boundingSphere.radius=n}begin(){let e=this.spec.playOnStart!==!1;this.phase=0,this.sinceStart=e?h:0,this.sinceStop=e?-1:h,this.sinceBurst=h,!this.loop&&e&&(this.sinceBurst=0),this.write()}rest(){this.phase=S,this.cycle=0,this.sinceStart=h,this.sinceStop=-1,this.sinceBurst=this.loop?h:this.life*.25,this.write()}start(){this.loop?this.sinceStop>=0&&(this.sinceStart=0,this.sinceStop=-1):this.sinceBurst=0,this.write()}stop(){this.loop&&this.sinceStop<0&&(this.sinceStop=0),this.write()}burst(){this.puff??=this.add(!0),this.place(),this.cycle=(this.cycle+1)%64,this.sinceBurst=0,this.host.count(),this.write()}advance(e){let a=this.phase+e/this.life;this.phase=a%1,this.cycle=(this.cycle+Math.floor(a))%64,this.sinceStart=Math.min(h,this.sinceStart+e),this.sinceStop>=0&&(this.sinceStop=Math.min(h,this.sinceStop+e)),this.sinceBurst=Math.min(h,this.sinceBurst+e),this.write()}write(){if(this.loop){let e=this.loop.material.uniforms;e.uPhase.value=this.phase,e.uCycle.value=this.cycle,e.uSinceStart.value=this.sinceStart,e.uSinceStop.value=this.sinceStop,this.loop.visible=this.sinceStop<this.life,this.loop.material.uniformsNeedUpdate=!0}if(this.puff){let e=this.puff.material.uniforms;e.uSinceStart.value=this.sinceBurst,e.uCycle.value=this.cycle,this.puff.visible=this.sinceBurst<this.life,this.puff.material.uniformsNeedUpdate=!0}}thin(e,a){this.drawn=e;for(let i of this.meshes)i.geometry.setDrawRange(0,e*6),i.material.uniforms.uCap.value=a}dispose(){for(let e of this.meshes)e.removeFromParent(),e.geometry.dispose(),e.material.dispose();this.meshes.length=0}};function I(){let s=new Map,e=!1,a="high",i=!1,n=null,t={get size(){return s.size},count(){i=!0},settle(){if(!i)return;i=!1;let o=[...s.values()],l=F(o.map(f=>f.wanted),a);o.forEach((f,u)=>f.thin(l[u],g[a]??g.high))},create(o,l,f){t.remove(o);let u=new x(t,l,f.matrixWorld);return u.attach(f),s.set(o,u),e?u.begin():u.rest(),i=!0,t.settle(),u},remove(o){let l=s.get(o);l&&(l.dispose(),s.delete(o),i=!0)},get:o=>s.get(o)??null,setPlaying(o){e=!!o;for(let l of s.values())e?l.begin():l.rest()},act(o,l){s.get(o)?.[l](),t.settle()},advance(o){t.settle();for(let l of s.values())l.advance(o)},preview(o,l){t.settle();let f=!1;for(let[u,c]of s)l.has(u)?(c.live=!0,f=!0,c.puff&&!c.loop&&c.sinceBurst>c.life+.5&&c.burst(),c.advance(o)):c.live&&(c.live=!1,c.rest(),f=!0);return f},setQuality(o){a=o,i=!0,t.settle()},warm(o){n||(n=P({effect:"fire"},1,!1),n.material.uniforms.uHide.value=1,n.onBeforeRender=()=>{},n.onAfterRender=()=>{n.visible=!1},n.frustumCulled=!1,o.add(n))},dispose(){for(let o of[...s.keys()])t.remove(o);n?.removeFromParent(),n?.geometry.dispose(),n?.material.dispose(),n=null}};return t}return L(q);})();
return part;
};
