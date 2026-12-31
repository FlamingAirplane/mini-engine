/* Mini Engine. Uses the three.js of mini-engine.runtime.js. */
(globalThis.__miniEngineLook ??= {}).picture = () => {
var part=(()=>{var xe=Object.defineProperty;var lt=Object.getOwnPropertyDescriptor;var it=Object.getOwnPropertyNames;var ut=Object.prototype.hasOwnProperty;var st=(e,t)=>{for(var a in t)xe(e,a,{get:t[a],enumerable:!0})},ct=(e,t,a,f)=>{if(t&&typeof t=="object"||typeof t=="function")for(let h of it(t))!ut.call(e,h)&&h!==a&&xe(e,h,{get:()=>t[h],enumerable:!(f=lt(t,h))||f.enumerable});return e};var ft=e=>ct(xe({},"__esModule",{value:!0}),e);var Lt={};st(Lt,{start:()=>Ft});var s=globalThis.__miniEngineThree,zt=s.AdditiveBlending,At=s.Box3,Pt=s.BufferAttribute,Bt=s.BufferGeometry,ce=s.Camera,Ot=s.CanvasTexture,Rt=s.ClampToEdgeWrapping,Z=s.Color,kt=s.CubeCamera,Ut=s.Data3DTexture,Gt=s.DataTexture,re=s.DepthTexture,Nt=s.DoubleSide,Wt=s.EquirectangularReflectionMapping,It=s.FloatType,Ht=s.FogExp2,jt=s.Frustum,Q=s.HalfFloatType,Vt=s.HemisphereLight,Xt=s.LightProbe,$t=s.LinearFilter,qt=s.Matrix4,fe=s.Mesh,_e=s.MeshBasicMaterial,Yt=s.MeshPhysicalMaterial,Kt=s.MeshStandardMaterial,ae=s.NearestFilter,Zt=s.NoBlending,pe=s.NoToneMapping,Qt=s.NormalBlending,Jt=s.PMREMGenerator,he=s.PlaneGeometry,te=s.Scene,le=s.ShaderMaterial,eo=s.Sphere,W=s.Vector2,ze=s.Vector3,to=s.VideoTexture,oo=s.WebGLCubeRenderTarget,j=s.WebGLRenderTarget;var pt=`
  vec2 cell = floor(gl_FragCoord.xy / uCanvas * uSmall) + 0.5;
  vec2 off = cell / uSmall * uCanvas - gl_FragCoord.xy;
  float plane = gl_FragCoord.z + dFdx(gl_FragCoord.z) * off.x + dFdy(gl_FragCoord.z) * off.y;
  if (texture2D(tWorldDepth, cell / uSmall).x < plane - 3e-7) discard;
`;function ht(e,t){for(;e;e=e.parent){if(!e.visible)return!1;if(e===t)return!0}return!1}function Ae(){let e={tWorldDepth:{value:null},uSmall:{value:new W},uCanvas:{value:new W}},t=new Map,a=new te;a.matrixWorldAutoUpdate=!1;let f=a.children;function h(i){let m=t.get(i);if(!m){let l=new _e({fog:!1});l.onBeforeCompile=T=>{Object.assign(T.uniforms,e),T.fragmentShader=`uniform sampler2D tWorldDepth;
uniform vec2 uSmall;
uniform vec2 uCanvas;
${T.fragmentShader.replace("#include <clipping_planes_fragment>",`${pt}
#include <clipping_planes_fragment>`)}`},l.customProgramCacheKey=()=>"sharp-screen";let w=()=>{i.removeEventListener("dispose",w),t.delete(i),l.dispose()};i.addEventListener("dispose",w),m={material:l,drop:w},t.set(i,m)}let{material:c}=m;return!!c.map!=!!i.map&&(c.needsUpdate=!0),c.map=i.map,c.color.copy(i.color),c}return{list(i){let m=i?.userData?.sharpScreens;return m?.size?[...m].filter(c=>ht(c,i)):[]},draw(i,m,c,l,w,T){let A=c.map(F=>F.material),{autoClear:v,toneMapping:E}=i;try{e.tWorldDepth.value=l,e.uSmall.value.set(w,T),i.getDrawingBufferSize(e.uCanvas.value);for(let F of c)F.material=h(F.material);a.children=c,i.autoClear=!1,i.toneMapping=pe,i.setRenderTarget(null),i.clearDepth(),i.render(a,m)}finally{a.children=f,c.forEach((F,O)=>{F.material=A[O]}),i.autoClear=v,i.toneMapping=E}},dispose(){for(let{drop:i}of[...t.values()])i()}}}var Pe=["#05060a","#0b0d18","#141833","#1f2350","#2e2a6b","#4a3a8c","#6d4fa8","#9a6fc4","#0a0c04","#1a1e10","#2e3a1c","#5a6a40","#94a348","#c8d4a8","#f3f7e4","#2a1a14","#4d2f22","#7a4a30","#a8744a","#d4a56a","#f0d9a0","#3a4048","#6b7480","#a4adb8","#1d4a5a","#3a8fa0","#7fd4d8","#b8405a","#f07a5a"],ie=Object.freeze({lines:200,palette:"room",dither:2});function mt(e){return e==null||e==="room"?Pe:Array.isArray(e)?e:Pe}function vt(e){return[1,3,5].map(t=>parseInt(String(e).slice(t,t+2),16)/255)}function me(e,t,a=ie.lines){let f=Math.max(1,e),h=Math.max(1,t),i=Math.min(f,h),c=Math.max(1,Math.min(Number(a)||ie.lines,i))/i;return{width:Math.max(1,Math.round(f*c)),height:Math.max(1,Math.round(h*c))}}function Re(e){let t=new Map;if(!e||typeof e!="object")return t;for(let[a,f]of Object.entries(e))typeof f=="string"&&t.set(String(a).toLowerCase(),f.toLowerCase());return t}var dt=`
  float bayer2(float x, float y) {
    if (x < 0.5) return y < 0.5 ? 0.0 : 3.0;
    return y < 0.5 ? 2.0 : 1.0;
  }
  // Ordered 4x4 pattern of the site: 0 8 2 10 / 12 4 14 6 / 3 11 1 9 / 15 7 13 5
  float bayer4(vec2 p) {
    vec2 hi = floor(p * 0.5);
    vec2 lo = mod(p, 2.0);
    return 4.0 * bayer2(hi.x, hi.y) + bayer2(lo.x, lo.y);
  }
`,Be=`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`,gt=`
  precision highp float;
  uniform sampler2D tScene;
  uniform vec3 uPalette[64];
  uniform int uCount;
  uniform float uDither;
  varying vec2 vUv;
  ${dt}
  void main() {
    // The world picture holds linear light; the palette is in screen colours.
    vec3 color = pow(clamp(texture2D(tScene, vUv).rgb, 0.0, 1.0), vec3(1.0 / 2.2));
    float threshold = bayer4(mod(floor(gl_FragCoord.xy), 4.0));
    color = clamp(color + (threshold - 7.5) * uDither / 255.0, 0.0, 1.0);
    vec3 best = uPalette[0];
    float bestDist = 1e9;
    for (int i = 0; i < 64; i++) {
      if (i >= uCount) break;
      vec3 d = color - uPalette[i];
      // Weighted towards how the eye sees brightness, as on the site.
      float dist = dot(d * d, vec3(3.0, 4.0, 2.0));
      if (dist < bestDist) { bestDist = dist; best = uPalette[i]; }
    }
    // Alpha 0 is a see-through screen (the youtube part), and stays one.
    gl_FragColor = texture2D(tScene, vUv).a < 0.002 ? vec4(0.0) : vec4(best, 1.0);
  }
`,xt=`
  precision highp float;
  uniform sampler2D tPicture;
  varying vec2 vUv;
  void main() { gl_FragColor = texture2D(tPicture, vUv); }
`;function Oe(e){let t=new fe(new he(2,2),e);t.frustumCulled=!1;let a=new te;return a.add(t),{scene:a,quad:t,eye:new ce}}function Se({renderer:e,settings:t={}}){let a=ie.lines,f=Array.from({length:64},()=>new ze),h=new le({uniforms:{tScene:{value:null},uPalette:{value:f},uCount:{value:0},uDither:{value:0}},vertexShader:Be,fragmentShader:gt,depthTest:!1,depthWrite:!1});function i(o){let{uniforms:r}=h,d=mt(o.palette);d.forEach((p,y)=>f[y]?.set(...vt(p))),r.uCount.value=d.length,r.uDither.value=o.dither??ie.dither,a=o.lines??ie.lines}i(t);let m=new le({uniforms:{tPicture:{value:null}},vertexShader:Be,fragmentShader:xt,depthTest:!1,depthWrite:!1}),c=Oe(h),l=Oe(m),w=null,T=null,A=0,v=0,E=1,F=1,O=!1,I=Ae(),_=!1;function H(){try{return e.extensions.has("EXT_color_buffer_half_float")||e.extensions.has("EXT_color_buffer_float")}catch{return!1}}function x(){w?.dispose(),T?.dispose();let o={minFilter:ae,magFilter:ae,depthBuffer:!0};H()&&(o.type=Q),w=new j(1,1,_?{...o,depthTexture:new re(1,1)}:o),T=new j(1,1,{minFilter:ae,magFilter:ae,depthBuffer:!1}),h.uniforms.tScene.value=w.texture,m.uniforms.tPicture.value=T.texture,A=0,v=0,L(E,F)}function L(o,r){if(O)return;E=Math.max(1,o),F=Math.max(1,r);let d=me(E,F,a);d.width===A&&d.height===v||(A=d.width,v=d.height,w.setSize(A,v),T.setSize(A,v))}x();function N({renderer:o,scene:r,camera:d},p){let y=I.list(r);if(y.length===0){p(!1);return}let R;for(let g of y)g.visible=!1;try{R=p(!0)}finally{for(let g of y)g.visible=!0}R&&I.draw(o,d,y,R,A,v)}return{pipeline:{seeThrough:!0,setSize:L,restore(){O||x()},render(o){if(O)return;let{renderer:r,scene:d,camera:p,width:y,height:R}=o;L(y,R);let g=r.toneMapping,C=r.getRenderTarget();try{r.toneMapping=pe,N(o,k=>(k&&!_&&(_=!0,x()),r.setRenderTarget(w),r.render(d,p),r.setRenderTarget(T),r.render(c.scene,c.eye),r.setRenderTarget(null),r.render(l.scene,l.eye),w.depthTexture))}finally{r.toneMapping=g,r.setRenderTarget(C)}}},get lines(){return a},set:i,withSharp:N,crushCopy(o,r,d,p){O||(L(d,p),h.uniforms.tScene.value=o,r.setRenderTarget(T),r.render(c.scene,c.eye),r.setRenderTarget(null),r.render(l.scene,l.eye))},dispose(){O||(O=!0,I.dispose(),w.dispose(),T.dispose(),c.quad.geometry.dispose(),h.dispose(),l.quad.geometry.dispose(),m.dispose())}}}var ke={name:"FXAAShader",uniforms:{tDiffuse:{value:null},resolution:{value:new W(1/1024,1/512)}},vertexShader:`

		varying vec2 vUv;

		void main() {

			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		uniform sampler2D tDiffuse;
		uniform vec2 resolution;
		varying vec2 vUv;

		#define EDGE_STEP_COUNT 6
		#define EDGE_GUESS 8.0
		#define EDGE_STEPS 1.0, 1.5, 2.0, 2.0, 2.0, 4.0
		const float edgeSteps[EDGE_STEP_COUNT] = float[EDGE_STEP_COUNT]( EDGE_STEPS );

		float _ContrastThreshold = 0.0312;
		float _RelativeThreshold = 0.063;
		float _SubpixelBlending = 1.0;

		vec4 Sample( sampler2D  tex2D, vec2 uv ) {

			return texture( tex2D, uv );

		}

		float SampleLuminance( sampler2D tex2D, vec2 uv ) {

			return dot( Sample( tex2D, uv ).rgb, vec3( 0.3, 0.59, 0.11 ) );

		}

		float SampleLuminance( sampler2D tex2D, vec2 texSize, vec2 uv, float uOffset, float vOffset ) {

			uv += texSize * vec2(uOffset, vOffset);
			return SampleLuminance(tex2D, uv);

		}

		struct LuminanceData {

			float m, n, e, s, w;
			float ne, nw, se, sw;
			float highest, lowest, contrast;

		};

		LuminanceData SampleLuminanceNeighborhood( sampler2D tex2D, vec2 texSize, vec2 uv ) {

			LuminanceData l;
			l.m = SampleLuminance( tex2D, uv );
			l.n = SampleLuminance( tex2D, texSize, uv,  0.0,  1.0 );
			l.e = SampleLuminance( tex2D, texSize, uv,  1.0,  0.0 );
			l.s = SampleLuminance( tex2D, texSize, uv,  0.0, -1.0 );
			l.w = SampleLuminance( tex2D, texSize, uv, -1.0,  0.0 );

			l.ne = SampleLuminance( tex2D, texSize, uv,  1.0,  1.0 );
			l.nw = SampleLuminance( tex2D, texSize, uv, -1.0,  1.0 );
			l.se = SampleLuminance( tex2D, texSize, uv,  1.0, -1.0 );
			l.sw = SampleLuminance( tex2D, texSize, uv, -1.0, -1.0 );

			l.highest = max( max( max( max( l.n, l.e ), l.s ), l.w ), l.m );
			l.lowest = min( min( min( min( l.n, l.e ), l.s ), l.w ), l.m );
			l.contrast = l.highest - l.lowest;
			return l;

		}

		bool ShouldSkipPixel( LuminanceData l ) {

			float threshold = max( _ContrastThreshold, _RelativeThreshold * l.highest );
			return l.contrast < threshold;

		}

		float DeterminePixelBlendFactor( LuminanceData l ) {

			float f = 2.0 * ( l.n + l.e + l.s + l.w );
			f += l.ne + l.nw + l.se + l.sw;
			f *= 1.0 / 12.0;
			f = abs( f - l.m );
			f = clamp( f / l.contrast, 0.0, 1.0 );

			float blendFactor = smoothstep( 0.0, 1.0, f );
			return blendFactor * blendFactor * _SubpixelBlending;

		}

		struct EdgeData {

			bool isHorizontal;
			float pixelStep;
			float oppositeLuminance, gradient;

		};

		EdgeData DetermineEdge( vec2 texSize, LuminanceData l ) {

			EdgeData e;
			float horizontal =
				abs( l.n + l.s - 2.0 * l.m ) * 2.0 +
				abs( l.ne + l.se - 2.0 * l.e ) +
				abs( l.nw + l.sw - 2.0 * l.w );
			float vertical =
				abs( l.e + l.w - 2.0 * l.m ) * 2.0 +
				abs( l.ne + l.nw - 2.0 * l.n ) +
				abs( l.se + l.sw - 2.0 * l.s );
			e.isHorizontal = horizontal >= vertical;

			float pLuminance = e.isHorizontal ? l.n : l.e;
			float nLuminance = e.isHorizontal ? l.s : l.w;
			float pGradient = abs( pLuminance - l.m );
			float nGradient = abs( nLuminance - l.m );

			e.pixelStep = e.isHorizontal ? texSize.y : texSize.x;

			if (pGradient < nGradient) {

				e.pixelStep = -e.pixelStep;
				e.oppositeLuminance = nLuminance;
				e.gradient = nGradient;

			} else {

				e.oppositeLuminance = pLuminance;
				e.gradient = pGradient;

			}

			return e;

		}

		float DetermineEdgeBlendFactor( sampler2D  tex2D, vec2 texSize, LuminanceData l, EdgeData e, vec2 uv ) {

			vec2 uvEdge = uv;
			vec2 edgeStep;
			if (e.isHorizontal) {

				uvEdge.y += e.pixelStep * 0.5;
				edgeStep = vec2( texSize.x, 0.0 );

			} else {

				uvEdge.x += e.pixelStep * 0.5;
				edgeStep = vec2( 0.0, texSize.y );

			}

			float edgeLuminance = ( l.m + e.oppositeLuminance ) * 0.5;
			float gradientThreshold = e.gradient * 0.25;

			vec2 puv = uvEdge + edgeStep * edgeSteps[0];
			float pLuminanceDelta = SampleLuminance( tex2D, puv ) - edgeLuminance;
			bool pAtEnd = abs( pLuminanceDelta ) >= gradientThreshold;

			for ( int i = 1; i < EDGE_STEP_COUNT && !pAtEnd; i++ ) {

				puv += edgeStep * edgeSteps[i];
				pLuminanceDelta = SampleLuminance( tex2D, puv ) - edgeLuminance;
				pAtEnd = abs( pLuminanceDelta ) >= gradientThreshold;

			}

			if ( !pAtEnd ) {

				puv += edgeStep * EDGE_GUESS;

			}

			vec2 nuv = uvEdge - edgeStep * edgeSteps[0];
			float nLuminanceDelta = SampleLuminance( tex2D, nuv ) - edgeLuminance;
			bool nAtEnd = abs( nLuminanceDelta ) >= gradientThreshold;

			for ( int i = 1; i < EDGE_STEP_COUNT && !nAtEnd; i++ ) {

				nuv -= edgeStep * edgeSteps[i];
				nLuminanceDelta = SampleLuminance( tex2D, nuv ) - edgeLuminance;
				nAtEnd = abs( nLuminanceDelta ) >= gradientThreshold;

			}

			if ( !nAtEnd ) {

				nuv -= edgeStep * EDGE_GUESS;

			}

			float pDistance, nDistance;
			if ( e.isHorizontal ) {

				pDistance = puv.x - uv.x;
				nDistance = uv.x - nuv.x;

			} else {

				pDistance = puv.y - uv.y;
				nDistance = uv.y - nuv.y;

			}

			float shortestDistance;
			bool deltaSign;
			if ( pDistance <= nDistance ) {

				shortestDistance = pDistance;
				deltaSign = pLuminanceDelta >= 0.0;

			} else {

				shortestDistance = nDistance;
				deltaSign = nLuminanceDelta >= 0.0;

			}

			if ( deltaSign == ( l.m - edgeLuminance >= 0.0 ) ) {

				return 0.0;

			}

			return 0.5 - shortestDistance / ( pDistance + nDistance );

		}

		vec4 ApplyFXAA( sampler2D  tex2D, vec2 texSize, vec2 uv ) {

			LuminanceData luminance = SampleLuminanceNeighborhood( tex2D, texSize, uv );
			if ( ShouldSkipPixel( luminance ) ) {

				return Sample( tex2D, uv );

			}

			float pixelBlend = DeterminePixelBlendFactor( luminance );
			EdgeData edge = DetermineEdge( texSize, luminance );
			float edgeBlend = DetermineEdgeBlendFactor( tex2D, texSize, luminance, edge, uv );
			float finalBlend = max( pixelBlend, edgeBlend );

			if (edge.isHorizontal) {

				uv.y += edge.pixelStep * finalBlend;

			} else {

				uv.x += edge.pixelStep * finalBlend;

			}

			return Sample( tex2D, uv );

		}

		void main() {

			gl_FragColor = ApplyFXAA( tDiffuse, resolution.xy, vUv );

		}`};var U=Object.freeze({exposure:1,tone:"none",brightness:0,contrast:0,saturation:1,warmth:0,bloom:0,bloomFrom:1,contact:0,contactSize:.3,vignette:0,edges:"auto"}),Ge=Object.freeze({off:0,film:4,neutral:7}),Ne=2,St=new Set(["none","film","neutral"]),bt=new Set(["auto","smooth","fast","off"]),V=(e,t,a=-1/0,f=1/0)=>Number.isFinite(e)?Math.min(f,Math.max(a,e)):t;function ve(e={}){let t=e??{};return{exposure:V(t.exposure,U.exposure,0,8),tone:St.has(t.tone)?t.tone:U.tone,brightness:V(t.brightness,U.brightness,-1,1),contrast:V(t.contrast,U.contrast,-1,1),saturation:V(t.saturation,U.saturation,0,2),warmth:V(t.warmth,U.warmth,-1,1),bloom:V(t.bloom,U.bloom,0,3),bloomFrom:V(t.bloomFrom,U.bloomFrom,0,10),contact:V(t.contact,U.contact,0,1),contactSize:V(t.contactSize,U.contactSize,.02,2),vignette:V(t.vignette,U.vignette,0,1),edges:bt.has(t.edges)?t.edges:U.edges}}function ue(e){let t=ve(e);return Object.entries(U).some(([a,f])=>t[a]!==f)}function We(e,t="high"){return!(e>0)||t==="low"?0:t==="medium"?4:2}var Ue=40;function Ie(e){let t=[];for(let a=Ue;a<=e*.75;a*=2)t.unshift(a);return t.length===0&&t.push(Math.max(1,Math.min(Ue,e))),t.unshift(Math.max(1,e)),t}function He(e,{samples:t=0,pixelRatio:a=1,quality:f="high"}={}){return e==="off"?"off":e==="smooth"?t>=2?"smooth":"fast":e==="fast"?"fast":f==="low"?"off":f==="high"&&t>=4&&a<=1.5?"smooth":"fast"}var Dt=`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`,je=`
  uniform float uExposure, uTone;

  const mat3 ACES_IN = mat3(
    vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACES_OUT = mat3(
    vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602)
  );

  vec3 aces(vec3 color) {
    color = ACES_IN * (color / 0.6);
    vec3 a = color * (color + 0.0245786) - 0.000090537;
    vec3 b = color * (0.983729 * color + 0.4329510) + 0.238081;
    return clamp(ACES_OUT * (a / b), 0.0, 1.0);
  }

  const mat3 ACES_IN_BACK = inverse(ACES_IN);
  const mat3 ACES_OUT_BACK = inverse(ACES_OUT);

  vec3 acesBack(vec3 color) {
    vec3 y = min(ACES_OUT_BACK * color, 1.0);
    vec3 a = 1.0 - 0.983729 * y;
    vec3 b = 0.0245786 - 0.4329510 * y;
    vec3 c = -(0.000090537 + 0.238081 * y);
    vec3 v = (-b + sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
    return max(ACES_IN_BACK * v * 0.6, 0.0);
  }

  vec3 neutral(vec3 color) {
    float x = min(color.r, min(color.g, color.b));
    color -= x < 0.08 ? x - 6.25 * x * x : 0.04;
    float peak = max(color.r, max(color.g, color.b));
    if (peak < 0.76) return color;
    float newPeak = 1.0 - 0.0576 / (peak - 0.52);
    color *= newPeak / peak;
    float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
    return mix(color, vec3(newPeak), g);
  }

  vec3 neutralBack(vec3 color) {
    // A clipped pixel may have been any brightness: take about what the film curve takes (15).
    color = min(color, 0.996);
    float newPeak = max(color.r, max(color.g, color.b));
    if (newPeak >= 0.76) {
      float peak = 0.0576 / (1.0 - newPeak) + 0.52;
      float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
      color = (color - newPeak * g) / (1.0 - g) * (peak / newPeak);
    }
    // Rounding can leave a pure colour a little below 0, which the curve would raise again.
    color = max(color, 0.0);
    float low = min(color.r, min(color.g, color.b));
    return color + (low < 0.04 ? sqrt(low / 6.25) - low : 0.04);
  }

  // Scene light to linear screen light, and back. Tone 0 (retro without a curve) only cuts at white.
  vec3 curve(vec3 light) {
    light *= uExposure;
    if (uTone < 0.5) return clamp(light, 0.0, 1.0);
    return uTone < 1.5 ? aces(light) : clamp(neutral(light), 0.0, 1.0);
  }
  vec3 uncurve(vec3 color) {
    return (uTone < 1.5 ? acesBack(color) : neutralBack(color)) / max(uExposure, 0.0001);
  }

  vec3 toScreen(vec3 color) {
    return mix(pow(color, vec3(0.41666)) * 1.055 - vec3(0.055), color * 12.92, vec3(lessThanEqual(color, vec3(0.0031308))));
  }
  vec3 toLinear(vec3 color) {
    return mix(pow(color * 0.9478672986 + vec3(0.0521327014), vec3(2.4)), color * 0.0773993808, vec3(lessThanEqual(color, vec3(0.04045))));
  }
`,be=`
  uniform sampler2D tDepth;
  uniform vec2 uSize;
  uniform mat4 uProjectionInverse;
  uniform float uFog, uFogNear, uFogFar, uFogDensity;

  // The middle of the full-size pixel: depth is not blended between pixels.
  vec2 texel(vec2 uv) {
    return (floor(uv * uSize) + 0.5) / uSize;
  }
  float depthAt(vec2 uv) {
    return texture2D(tDepth, uv).x;
  }
  vec3 viewPosition(vec2 uv) {
    vec4 position = uProjectionInverse * vec4(vec3(uv, depthAt(uv)) * 2.0 - 1.0, 1.0);
    return position.xyz / position.w;
  }
  // Only the distance: cheaper, and the same for every pixel with this depth.
  float viewZ(float depth) {
    float ndc = depth * 2.0 - 1.0;
    return (uProjectionInverse[2][2] * ndc + uProjectionInverse[3][2])
      / (uProjectionInverse[2][3] * ndc + uProjectionInverse[3][3]);
  }
  float fogAmount(vec2 uv) {
    if (uFog < 0.5 || depthAt(uv) >= 1.0) return 0.0;
    float z = -viewZ(depthAt(uv));
    return uFog < 1.5 ? smoothstep(uFogNear, uFogFar, z) : 1.0 - exp(-uFogDensity * uFogDensity * z * z);
  }
`,Ve=`
  precision highp float;
  uniform sampler2D tScene;
  uniform sampler2D tBloom;
  uniform sampler2D tContact;
  uniform sampler2D tDepth;
  uniform float uBloom, uContact, uOpen, uBrightness, uContrast, uSaturation, uWarmth, uVignette;
  uniform vec3 uSky;
  varying vec2 vUv;
  ${je}

  void main() {
    vec4 picture = texture2D(tScene, vUv);
    float contact = 1.0;
    if (uContact > 0.5 && texture2D(tDepth, vUv).x < 1.0) contact = texture2D(tContact, vUv).r;
    vec3 glow = uBloom > 0.0 ? texture2D(tBloom, vUv).rgb * uBloom : vec3(0.0);
    // With bloom the sky is left out of the world picture, so that it never glows: put it behind.
  #ifdef LINEAR
    vec3 light = picture.rgb;
    if (uOpen > 0.5) light += uSky * (1.0 - picture.a);
    vec3 color = curve(light * contact + glow);
  #else
    vec3 screen = picture.rgb;
    if (uOpen > 0.5) screen += toScreen(clamp(uSky, 0.0, 1.0)) * (1.0 - picture.a);
    vec3 color = toLinear(clamp(screen, 0.0, 1.0));
    if (contact < 0.999 || max(glow.r, max(glow.g, glow.b)) > 0.0005) color = curve(uncurve(color) * contact + glow);
  #endif

    color += uBrightness;
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = mix(vec3(luma), color, uSaturation);
    color = (color - 0.5) * (1.0 + uContrast) + 0.5;
    color += vec3(uWarmth, uWarmth * 0.35, -uWarmth) * 0.08;
    vec2 d = vUv - 0.5;
    color *= 1.0 - uVignette * dot(d, d) * 2.2;
  #ifdef LINEAR
    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  #else
    gl_FragColor = vec4(toScreen(clamp(color, 0.0, 1.0)), 1.0);
  #endif
  }
`,Xe=`
  precision highp float;
  uniform sampler2D tScene;
  uniform float uFrom, uOpen;
  uniform vec2 uOffset;
  uniform vec3 uFogColor;
  varying vec2 vUv;
  ${je}
  ${be}

  // A pixel's colour without fog, times the share of it that is seen; w is that share.
  vec4 shown(vec2 uv) {
    vec4 picture = texture2D(tScene, uv);
    float cover = uOpen > 0.5 ? picture.a : 1.0;
    if (cover <= 0.0) return vec4(0.0);
    vec3 color = picture.rgb / cover;
    float share = cover;
  #ifdef FOGGY
    float fog = fogAmount(uv);
    if (fog > 0.99) return vec4(0.0);
    // A smoothed edge against the sky may have the depth of the sky: its fog is not known.
    if (cover < 0.999 && depthAt(uv) >= 1.0) return vec4(0.0);
    vec3 haze = clamp(uFogColor, 0.0, 1.0);
  #ifndef LINEAR
    haze = toScreen(haze);
  #endif
    color = max(color - haze * fog, 0.0) / (1.0 - fog);
    share *= 1.0 - fog;
  #endif
  #ifndef LINEAR
    color = clamp(color, 0.0, 1.0);
  #endif
    return vec4(color * share, share);
  }

  void main() {
  #if defined(FOGGY)
    // Fog differs from pixel to pixel: take them singly.
    vec4 sum = 0.25 * (shown(texel(vUv + uOffset)) + shown(texel(vUv - uOffset))
      + shown(texel(vUv + vec2(uOffset.x, -uOffset.y))) + shown(texel(vUv + vec2(-uOffset.x, uOffset.y))));
  #elif defined(QUARTER)
    // Four blended samples cover all 16 pixels, so that a small lamp does not flicker.
    vec4 sum = 0.25 * (shown(vUv + uOffset) + shown(vUv - uOffset)
      + shown(vUv + vec2(uOffset.x, -uOffset.y)) + shown(vUv + vec2(-uOffset.x, uOffset.y)));
  #else
    // One blended sample is exact at half size.
    vec4 sum = shown(vUv);
  #endif
  #ifdef LINEAR
    vec3 light = sum.rgb;
  #else
    vec3 light = vec3(0.0);
    if (sum.a > 0.0) light = uncurve(toLinear(sum.rgb / sum.a)) * sum.a;
  #endif
    float bright = max(light.r, max(light.g, light.b));
    gl_FragColor = vec4(light * max(bright - uFrom, 0.0) / max(bright, 0.0001), 1.0);
  }
`,$e=`
  precision highp float;
  uniform sampler2D tPicture;
  uniform vec2 uStep;
  varying vec2 vUv;
  void main() {
    vec2 near = uStep * 0.5;
    vec2 cross_ = vec2(near.x, -near.y);
    vec3 sum = texture2D(tPicture, vUv + near).rgb + texture2D(tPicture, vUv - near).rgb
      + texture2D(tPicture, vUv + cross_).rgb + texture2D(tPicture, vUv - cross_).rgb;
    gl_FragColor = vec4(sum * 0.25, 1.0);
  }
`,qe=`
  precision highp float;
  uniform sampler2D tPicture;
  uniform vec2 uStep;
  varying vec2 vUv;
  vec3 at(float x, float y) {
    return texture2D(tPicture, vUv + uStep * vec2(x, y) * 0.5).rgb;
  }
  void main() {
    vec3 sum = at(0.0, 0.0) * 4.0
      + (at(1.0, 0.0) + at(-1.0, 0.0) + at(0.0, 1.0) + at(0.0, -1.0)) * 2.0
      + at(1.0, 1.0) + at(-1.0, 1.0) + at(1.0, -1.0) + at(-1.0, -1.0);
    gl_FragColor = vec4(sum / 16.0, 1.0);
  }
`,Ye=ke.fragmentShader.replace("float _SubpixelBlending = 1.0;","float _SubpixelBlending = 0.5;"),Ke=`
  precision highp float;
  uniform mat4 uProjection;
  uniform float uRadius, uStrength;
  varying vec2 vUv;
  ${be}

  // The difference to the neighbour on the same surface: the smaller of the two sides, and at
  // the border of the picture the side that has a neighbour.
  vec3 along(vec3 here, vec2 uv, vec2 next) {
    vec3 ahead = viewPosition(uv + next) - here;
    vec3 behind = here - viewPosition(uv - next);
    if (any(greaterThan(uv + next, vec2(1.0)))) return behind;
    if (any(lessThan(uv - next, vec2(0.0)))) return ahead;
    return abs(ahead.z) < abs(behind.z) ? ahead : behind;
  }

  void main() {
    vec2 uv = texel(vUv);
    gl_FragColor = vec4(1.0);
    if (depthAt(uv) >= 1.0) return;
    vec3 here = viewPosition(uv);
    vec3 normal = normalize(cross(along(here, uv, vec2(1.0 / uSize.x, 0.0)), along(here, uv, vec2(0.0, 1.0 / uSize.y))));
    bool flatCamera = uProjection[3][3] > 0.5;
    if (dot(normal, flatCamera ? vec3(0.0, 0.0, 1.0) : -here) < 0.0) normal = -normal;

    // The reach in pixels of the full picture; very close up it stops at a quarter of the height.
    float reach = uRadius * uProjection[1][1] * 0.5 * uSize.y / (flatCamera ? 1.0 : max(-here.z, 0.01));
    reach = min(reach, 0.25 * uSize.y);
    if (reach < 2.0) return;
    float rise = 0.004 + 0.0008 * abs(here.z);

    vec2 cell = mod(floor(gl_FragCoord.xy), 4.0);
    float shade = 0.0;
    for (int i = 0; i < 8; i++) {
      float angle = (float(i) + (cell.x + 0.5) * 0.25) * 0.7853982;
      vec2 way = vec2(cos(angle), sin(angle)) * reach / uSize;
      float most = 0.0;
      for (int j = 0; j < 2; j++) {
        vec2 at = uv + way * (float(j) + (cell.y + 0.5) * 0.25) * 0.5;
        if (at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0) continue;
        vec3 to = viewPosition(texel(at)) - here;
        float far2 = dot(to, to);
        float above = dot(normal, to);
        if (above > rise && far2 < uRadius * uRadius) {
          most = max(most, (above / sqrt(far2) - 0.1) * (1.0 - far2 / (uRadius * uRadius)));
        }
      }
      shade += most;
    }
    shade = clamp(shade * 0.4, 0.0, 1.0) * (1.0 - fogAmount(uv));
    gl_FragColor = vec4(vec3(1.0 - uStrength * shade), 1.0);
  }
`,Ze=`
  precision highp float;
  uniform sampler2D tPicture;
  uniform vec2 uStep;
  uniform float uRadius;
  varying vec2 vUv;
  ${be}

  void main() {
    gl_FragColor = vec4(1.0);
    float centre = depthAt(texel(vUv));
    if (centre >= 1.0) return;
    float z = viewZ(centre);
    float near = max(0.5 * uRadius, 0.02 * abs(z));
    float sum = 0.0;
    float total = 0.0;
    for (int i = -2; i <= 2; i++) {
      vec2 at = vUv + uStep * float(i);
      float depth = depthAt(texel(at));
      if (depth >= 1.0 || abs(viewZ(depth) - z) > near) continue;
      float weight = (i == -2 || i == 2) ? 0.5 : 1.0;
      sum += texture2D(tPicture, at).r * weight;
      total += weight;
    }
    if (total > 0.0) gl_FragColor = vec4(vec3(sum / total), 1.0);
  }
`;function J(e,t={},a){let f=new le({vertexShader:Dt,fragmentShader:e,uniforms:t,depthTest:!1,depthWrite:!1,...a!==void 0?{blending:a}:{}}),h=new fe(new he(2,2),f);h.frustumCulled=!1;let i=new te;return i.add(h),{material:f,uniforms:f.uniforms,scene:i,camera:new ce,render(m,c=null){m.setRenderTarget(c),m.render(i,this.camera)},dispose(){h.geometry.dispose(),f.dispose()}}}var Tt=4;function yt(e){try{return e.capabilities?.isWebGL2||e.extensions.has("EXT_color_buffer_half_float")||e.extensions.has("EXT_color_buffer_float")}catch{return!1}}var Qe=e=>Math.max(0,Math.min(Tt,Number(e?.capabilities?.maxSamples)||0));function wt(e,{samples:t,bloom:a,depth:f}){let h=new j(1,1,{depthBuffer:!0,...a?{type:Q}:{},...t?{samples:t}:{},...f?{depthTexture:new re(1,1)}:{}});return h.isXRRenderTarget=!0,h.texture.colorSpace=e.outputColorSpace??"srgb",a||(h.texture.internalFormat="RGBA8"),h}function Et({halfFloat:e,depth:t}){return new j(1,1,{depthBuffer:!0,...e?{type:Q}:{},...t?{depthTexture:new re(1,1)}:{}})}function Je({renderer:e,settings:t={},width:a=1,height:f=1,pixelRatio:h=1,quality:i="high",warn:m,retro:c=!1}={}){let l=ve(t),w=yt(e),T=i==="medium"||i==="low"?i:"high";function A({bloom:n,contact:u,edges:B},S=T){let b=u>0&&S==="high",M=He(B,{samples:Qe(e),pixelRatio:h,quality:S});return b&&M==="smooth"&&(M="fast"),c&&(M="off"),{bloom:w?We(n,S):0,contact:b,edges:M}}let{bloom:v,contact:E,edges:F}=A(l);l.bloom>0&&v===0&&T!=="low"&&m?.("Bloom needs a picture with more than 8 bits, so it is off.");let O=F==="smooth"?Qe(e):0,I=n=>n==="neutral"?2:c&&n==="none"?0:1,_=null,H=null,x=[],L=null,N=null,X=0,o=0,r=Math.max(1,a),d=Math.max(1,f),p=Math.max(.1,h),y=!1,R=!1,g={tDepth:{value:null},uSize:{value:new W(1,1)},uProjectionInverse:{value:new Float32Array(16)},uFog:{value:0},uFogNear:{value:1},uFogFar:{value:2},uFogDensity:{value:0},uExposure:{value:1},uTone:{value:I(l.tone)},uOpen:{value:0}},C=J(Ve,{tScene:{value:null},tBloom:{value:null},tContact:{value:null},tDepth:g.tDepth,uBloom:{value:0},uContact:{value:E?1:0},uOpen:g.uOpen,uSky:{value:new Z},uExposure:g.uExposure,uTone:g.uTone,uBrightness:{value:l.brightness},uContrast:{value:l.contrast},uSaturation:{value:l.saturation},uWarmth:{value:l.warmth},uVignette:{value:l.vignette}});c&&(C.material.defines={LINEAR:""});let k=F==="fast"?J(Ye,{tDiffuse:{value:null},resolution:{value:new W(1,1)}}):null,D=v?J(Xe,{...g,tScene:{value:null},uFrom:{value:l.bloomFrom},uFogColor:{value:new Z},uOffset:{value:new W}}):null,se=n=>({...n?{FOGGY:""}:{},...c?{LINEAR:""}:{},...v===4?{QUARTER:""}:{}});D&&(D.material.defines=se(!1));let Te=(n,u)=>v?J(n,{tPicture:{value:null},uStep:{value:new W}},u):null,ye=Te($e),we=Te(qe,Ne),P=E?J(Ke,{...g,uProjection:{value:new Float32Array(16)},uRadius:{value:l.contactSize},uStrength:{value:l.contact}}):null,Ee=(n,u)=>E?J(Ze,{...g,tPicture:{value:null},uStep:{value:new W(n,u)},uRadius:{value:l.contactSize}}):null,q=Ee(1,0),Y=Ee(0,1),$=[];function et(){$.length=0,$.push("world"),P&&$.push("contact","contact-blur-x","contact-blur-y"),D&&$.push("bloom-bright");for(let n=1;n<x.length;n++)$.push(`bloom-down-${n}`);for(let n=x.length-2;n>=0;n--)$.push(`bloom-up-${n}`);$.push("final"),k&&$.push("fxaa")}C.scene.name="final",k&&(k.scene.name="fxaa"),P&&(P.scene.name="contact"),q&&(q.scene.name="contact-blur-x"),Y&&(Y.scene.name="contact-blur-y"),D&&(D.scene.name="bloom-bright");let tt=new Z,Ce=new Z,Me=new Z,ot=new Z(0),oe={depthBuffer:!1};function Fe(){_?.dispose(),H?.dispose();for(let n of x.splice(0))n.dispose();L?.dispose(),N?.dispose()}function de(){Fe();let n=!!(R||P||D);_=c?Et({halfFloat:w,depth:n}):wt(e,{samples:O,bloom:v,depth:n}),H=k||c?new j(1,1,c&&w?{...oe,type:Q}:oe):null,L=P?new j(1,1,oe):null,N=P?new j(1,1,oe):null,g.tDepth.value=_.depthTexture??null,C.uniforms.tScene.value=_.texture,C.uniforms.tContact.value=L?.texture??null,k&&(k.uniforms.tDiffuse.value=H.texture),D&&(D.uniforms.tScene.value=_.texture),q&&(q.uniforms.tPicture.value=L.texture),Y&&(Y.uniforms.tPicture.value=N.texture),X=0,o=0,ge(r,d,p)}function nt(n,u){if(!v)return;let B=Math.max(1,Math.floor(n/v)),S=Math.max(1,Math.floor(u/v)),b=Ie(S);for(;x.length>b.length;)x.pop().dispose();for(;x.length<b.length;)x.push(new j(1,1,{...oe,type:Q}));b.forEach((M,G)=>{x[G].setSize(Math.max(1,Math.round(B*M/S)),M)}),C.uniforms.tBloom.value=x[0].texture,C.uniforms.uBloom.value=l.bloom/x.length}function ge(n,u,B=p){if(y)return;r=Math.max(1,n),d=Math.max(1,u),p=Math.max(.1,B);let S=Math.max(1,Math.round(r*p)),b=Math.max(1,Math.round(d*p));if(S===X&&b===o)return;X=S,o=b,_.setSize(S,b),H?.setSize(S,b),nt(S,b),et();let M=Math.max(1,Math.floor(S/2)),G=Math.max(1,Math.floor(b/2));L?.setSize(M,G),N?.setSize(M,G),q?.uniforms.uStep.value.set(1/M,0),Y?.uniforms.uStep.value.set(0,1/G),g.uSize.value.set(S,b),D?.uniforms.uOffset.value.set((v||1)/4/S,(v||1)/4/b),k?.uniforms.resolution.value.set(1/S,1/b)}function rt(n,u){n?.projectionMatrixInverse&&(g.uProjectionInverse.value=n.projectionMatrixInverse),P&&n?.projectionMatrix&&(P.uniforms.uProjection.value=n.projectionMatrix),g.uFog.value=u?u.isFogExp2?2:1:0,D&&!!u!="FOGGY"in D.material.defines&&(D.material.defines=se(!!u),D.material.needsUpdate=!0),u&&(g.uFogNear.value=u.near??1,g.uFogFar.value=u.far??2,g.uFogDensity.value=u.density??0,D?.uniforms.uFogColor.value.copy(u.color))}function at(n,u,B){let{background:S,fog:b}=u,M=null,G=!1,ne=[];try{l.exposure!==1&&!c&&(S?.isColor&&(u.background=tt.copy(S).multiplyScalar(l.exposure)),b?.color&&(Ce.copy(b.color),b.color.multiplyScalar(l.exposure),G=!0)),g.uOpen.value=D&&u.background?.isColor?1:0,g.uOpen.value&&(C.uniforms.uSky.value.copy(u.background),u.background=null,n.getClearColor(Me),M=n.getClearAlpha(),n.setClearColor(ot,0)),rt(B,b),P&&u.traverse?.(K=>{let{material:ee}=K;if(!(!K.isMesh||!ee))for(let z of Array.isArray(ee)?ee:[ee])z.transparent&&z.depthWrite&&(z.depthWrite=!1,ne.push(z))}),n.setRenderTarget(_),n.render(u,B)}finally{for(let K of ne)K.depthWrite=!0;M!==null&&n.setClearColor(Me,M),G&&b.color.copy(Ce),u.background!==S&&(u.background=S)}}function Le(n,u,B,S,b){u.uniforms.tPicture.value=S.texture,u.uniforms.uStep.value.set(1/S.width,1/S.height),u.scene.name=B,u.render(n,b)}return de(),{passes:$,look:l,sizes(){return{scene:[X,o],bloom:x.length?[x[0].width,x[0].height]:null,contact:L?[L.width,L.height]:null}},setSize:ge,set(n,u=T){let B=ve(n),S=u==="medium"||u==="low"?u:"high",b=A(B,S);if(y||b.bloom!==v||b.contact!==E||b.edges!==F)return!1;T=S,Object.assign(l,B),g.uTone.value=I(l.tone);for(let[M,G]of[["uBrightness","brightness"],["uContrast","contrast"],["uSaturation","saturation"],["uWarmth","warmth"],["uVignette","vignette"]])C.uniforms[M].value=l[G];if(x.length>0&&(C.uniforms.uBloom.value=l.bloom/x.length),D&&(D.uniforms.uFrom.value=l.bloomFrom),P){P.uniforms.uStrength.value=l.contact;for(let M of[P,q,Y])M.uniforms.uRadius.value=l.contactSize}return!0},finalTexture(){return c?H?.texture??null:null},keepDepth(){R||y||(R=!0,_.depthTexture||de())},depthTexture(){return _?.depthTexture??null},restore(){y||de()},render({renderer:n=e,scene:u,camera:B,width:S=r,height:b=d,pixelRatio:M=p}){if(y)return;ge(S,b,M);let{toneMapping:G,autoClear:ne}=n,K=n.toneMappingExposure??1,ee=n.getRenderTarget();try{if(n.toneMapping=Ge[l.tone==="neutral"?"neutral":g.uTone.value?"film":"off"],n.toneMappingExposure=K*l.exposure,g.uExposure.value=(g.uTone.value?K:1)*l.exposure,at(n,u,B),P&&(P.render(n,L),q.render(n,N),Y.render(n,L)),D){D.render(n,x[0]);for(let z=1;z<x.length;z++)Le(n,ye,`bloom-down-${z}`,x[z-1],x[z]);n.autoClear=!1;for(let z=x.length-2;z>=0;z--)Le(n,we,`bloom-up-${z}`,x[z+1],x[z]);n.autoClear=ne}C.render(n,H),k?.render(n,null)}finally{n.autoClear=ne,n.toneMapping=G,n.toneMappingExposure=K,n.setRenderTarget(ee)}},dispose(){y||(y=!0,Fe(),C.dispose(),k?.dispose(),D?.dispose(),ye?.dispose(),we?.dispose(),P?.dispose(),q?.dispose(),Y?.dispose())}}}function De(e){return e==="medium"||e==="low"?e:"high"}function Ct(e){return De(e?.settings?.quality)}function Mt(e,t){return{setSize(a,f,h){let i=me(a,f,t.lines);e.setSize(i.width,i.height,1),t.pipeline.setSize(a,f,h)},restore(){e.restore(),t.pipeline.restore()},render(a){let f=me(a.width,a.height,t.lines);t.withSharp(a,h=>(h&&e.keepDepth(),e.render({...a,width:f.width,height:f.height,pixelRatio:1}),t.crushCopy(e.finalTexture(),a.renderer,a.width,a.height),h?e.depthTexture():null))}}}function Ft({viewport:e,scene:t,sceneView:a,warn:f,quality:h,retroLook:i=!0}){let m=t?.settings?.look??{},c=h?De(h):Ct(t),l=i!==!1,{renderer:w}=e,T=(o,r)=>f?.(`${o} could not be made, so the picture is drawn without ${o==="The retro look"?"it":"them"}. ${r?.message??""}`.trim()),A=(o,r,d)=>Je({renderer:w,settings:o,pixelRatio:w?.getPixelRatio?.()??1,quality:r,warn:f,retro:d}),v=null;if(l&&m.retro)try{v=Se({renderer:w,settings:m.retro})}catch(o){T("The retro look",o)}let E=null;if(ue(m))try{E=A(m,c,!!v)}catch(o){T("The look settings",o)}let F=null,O=null;function I(o={}){if(o===O||JSON.stringify(o)===JSON.stringify(O))return;O=o;let r=Re(o);F=r.size>0?r:null,a?.setColorSwap?.(F)}v&&I(m.retro.swaps);let _=(o,r,d)=>{let{renderer:p,scene:y,camera:R}=r;if(!o){let D=p.getRenderTarget();try{p.setRenderTarget(d),p.render(y,R)}finally{p.setRenderTarget(D)}return}let g=p.setRenderTarget,C=p.getRenderTarget,k=C.call(p);p.setRenderTarget=function(D,...se){return g.call(this,D===null?d:D,...se)},p.getRenderTarget=function(){let D=C.call(this);return D===d?null:D};try{o.render(r)}finally{p.setRenderTarget=g,p.getRenderTarget=C,g.call(p,k)}},H=o=>o&&(o.renderToTarget=(r,d)=>_(o,r,d),o),x=(o,r)=>H(r&&o?Mt(o,r):r?.pipeline??o??void 0);function L({look:o={}}){return(l&&!!o.retro)!==!!v||ue(o)!==ue(m)||E&&!E.set(o,c)?!1:(m=o,v&&(v.set(o.retro),I(o.retro.swaps)),!0)}function N(o){X.pipeline=o,o&&(o.failed??=r=>T("The look",r)),e.setPipeline?.(o??null),e.requestRender?.()}let X={set:L,setQuality(o){let r=De(o);if(r===c||(c=r,!E||E.set(m,r)))return;let d;try{d=A(m,r,!!v)}catch(y){T("The look settings",y);return}let p=E;E=d,N(x(d,v)),p.dispose()},setRetroLook(o){let r=o!==!1;if(r===l)return;l=r;let d=l&&!!m.retro;if(d===!!v)return;let p=null;if(d)try{p=Se({renderer:w,settings:m.retro})}catch(C){T("The retro look",C);return}let y=null;if(ue(m))try{y=A(m,c,!!p)}catch(C){p?.dispose(),T("The look settings",C);return}let R=v,g=E;v=p,E=y,I(p?m.retro.swaps:{}),N(x(y,p)),R?.dispose(),g?.dispose()},pipeline:x(E,v),renderToTarget(o,r){_(X.pipeline,o,r)},dispose(){F!==null&&a?.colorSwap===F&&a.setColorSwap(null),v?.dispose(),E?.dispose()}};return X}return ft(Lt);})();
return part;
};
