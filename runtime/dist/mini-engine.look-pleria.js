/* Mini Engine. Uses the three.js of mini-engine.runtime.js. */
(globalThis.__miniEngineLook ??= {}).pleria = () => {
var part=(()=>{var se=Object.defineProperty;var Ie=Object.getOwnPropertyDescriptor;var Be=Object.getOwnPropertyNames;var He=Object.prototype.hasOwnProperty;var Oe=(a,t)=>{for(var s in t)se(a,s,{get:t[s],enumerable:!0})},Ge=(a,t,s,i)=>{if(t&&typeof t=="object"||typeof t=="function")for(let u of Be(t))!He.call(a,u)&&u!==s&&se(a,u,{get:()=>t[u],enumerable:!(i=Ie(t,u))||i.enumerable});return a};var Xe=a=>Ge(se({},"__esModule",{value:!0}),a);var rt={};Oe(rt,{start:()=>ot});var r=globalThis.__miniEngineThree,it=r.AdditiveBlending,st=r.Box3,ct=r.BufferAttribute,ut=r.BufferGeometry,De=r.Camera,ft=r.CanvasTexture,ce=r.ClampToEdgeWrapping,te=r.Color,vt=r.CubeCamera,dt=r.Data3DTexture,mt=r.DataTexture,Te=r.DepthTexture,pt=r.DoubleSide,ht=r.EquirectangularReflectionMapping,gt=r.FloatType,xt=r.FogExp2,yt=r.Frustum,ue=r.HalfFloatType,St=r.HemisphereLight,bt=r.LightProbe,$=r.LinearFilter,fe=r.Matrix4,Ce=r.Mesh,Mt=r.MeshBasicMaterial,Dt=r.MeshPhysicalMaterial,Tt=r.MeshStandardMaterial,Z=r.NearestFilter,we=r.NoBlending,ve=r.NoToneMapping,Ct=r.NormalBlending,wt=r.PMREMGenerator,Ue=r.PlaneGeometry,Le=r.Scene,X=r.ShaderMaterial,Ut=r.Sphere,Y=r.Vector2,B=r.Vector3,Lt=r.VideoTexture,Pt=r.WebGLCubeRenderTarget,ae=r.WebGLRenderTarget;var S=Object.freeze({emptySpace:"flat",size:6,minShape:0,shapeContrast:.5,followShapes:!0,style:"calm",minPieceSize:3,maxPieceSize:14,raised:!0,lineDarkness:.35,shadeVariety:.35,unevenness:.25}),J=Object.freeze({flat:0,dark:1,sharp:2}),H=Object.freeze({calm:0,lively:1}),b=6,de=Object.freeze({high:{flowPasses:3,searchMode:1,maxLights:6,specMode:2},medium:{flowPasses:1,searchMode:1,maxLights:3,specMode:1},low:{flowPasses:0,searchMode:0,maxLights:1,specMode:0}}),N=(a,t,s,i)=>Number.isFinite(a)?Math.min(i,Math.max(s,a)):t;function re(a){return a==="medium"||a==="low"?a:"high"}function Pe(a={}){let t=a&&typeof a=="object"?a:{},s=N(t.minPieceSize,S.minPieceSize,2,24),i=N(t.maxPieceSize,S.maxPieceSize,4,48);return s>i&&(i=Math.max(4,s),s=Math.min(s,i)),{emptySpace:Object.hasOwn(J,t.emptySpace)?t.emptySpace:S.emptySpace,size:N(t.size,S.size,2,32),minShape:N(t.minShape,S.minShape,0,1),shapeContrast:N(t.shapeContrast,S.shapeContrast,0,2),followShapes:typeof t.followShapes=="boolean"?t.followShapes:S.followShapes,style:Object.hasOwn(H,t.style)?t.style:S.style,minPieceSize:s,maxPieceSize:i,raised:typeof t.raised=="boolean"?t.raised:S.raised,lineDarkness:N(t.lineDarkness,S.lineDarkness,0,1),shadeVariety:N(t.shadeVariety,S.shadeVariety,0,1),unevenness:N(t.unevenness,S.unevenness,0,1)}}function me(a,t,s=1){let i=Math.max(1,Number(t)||800),u=Math.max(.1,Number(s)||1);return Math.max(2,a*(i/800)*u)}function Ye(a){try{return!!(a?.capabilities?.isWebGL2||a?.extensions?.has?.("EXT_color_buffer_half_float")||a?.extensions?.has?.("EXT_color_buffer_float"))}catch{return!1}}var U=new B,pe=new B,j=new te;function ze(a,t=b,s=null){let i=s??{count:0,ambient:new B(.18,.18,.2),posDir:Array.from({length:b},()=>new B),color:Array.from({length:b},()=>new B),type:new Array(b).fill(0),range:new Array(b).fill(0)};i.count=0,i.ambient.set(.12,.12,.14);let u=Math.max(0,Math.min(b,t));if(!a||typeof a!="object")return i;let M=(n,o)=>{if(!n||!o||n.visible===!1)return;if(n.isLight){let f=Number(n.intensity)||0;if(f>0){if(n.isAmbientLight||n.isHemisphereLight)j.copy(n.color??{r:1,g:1,b:1}).multiplyScalar(f*.45),i.ambient.x+=j.r,i.ambient.y+=j.g,i.ambient.z+=j.b;else if(i.count<u&&(n.isDirectionalLight||n.isPointLight||n.isSpotLight)){let v=i.count++;j.copy(n.color??{r:1,g:1,b:1}).multiplyScalar(f),i.color[v].set(j.r,j.g,j.b),n.isDirectionalLight?(n.getWorldPosition?.(U)??U.copy(n.position??{x:0,y:1,z:0}),n.target?.getWorldPosition?.(pe)??pe.set(0,0,0),U.sub(pe),U.lengthSq()<1e-6&&U.set(.4,1,.3),U.normalize(),i.posDir[v].copy(U),i.type[v]=0,i.range[v]=0):(n.getWorldPosition?.(U)??U.copy(n.position??{x:0,y:2,z:0}),i.posDir[v].copy(U),i.type[v]=1,i.range[v]=Number(n.distance)>0?Number(n.distance):0)}}}let C=n.children;if(Array.isArray(C))for(let f=0;f<C.length;f++)M(C[f],!0)};return M(a,!0),i}var oe=`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`,Qe=`
  precision highp float;
  uniform sampler2D tScene;
  uniform vec2 uTexel;
  uniform float uCellPx;
  uniform int uEmptySpace;
  uniform float uMinShape;
  uniform float uShapeContrast;
  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  void main() {
    vec2 cell = floor(gl_FragCoord.xy / uCellPx);
    vec2 f = fract(gl_FragCoord.xy / uCellPx);
    vec2 cellOrigin = cell * uCellPx;

    vec3 avgColor = vec3(0.0);
    float minLum = 1.0;
    float maxLum = 0.0;
    for (int j = 0; j < 3; j++) {
      for (int i = 0; i < 3; i++) {
        vec2 tapPx = cellOrigin + (vec2(float(i), float(j)) + 0.5) * (uCellPx / 3.0);
        vec2 tapUv = clamp(tapPx * uTexel, uTexel * 0.5, 1.0 - uTexel * 0.5);
        vec3 c = texture2D(tScene, tapUv).rgb;
        avgColor += c;
        float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
        minLum = min(minLum, lum);
        maxLum = max(maxLum, lum);
      }
    }
    avgColor /= 9.0;
    float lumRange = maxLum - minLum;

    float h = hash12(cell);
    float factor = clamp(h * 0.75 + lumRange * uShapeContrast, 0.0, 1.0);
    float coverage = clamp(mix(uMinShape, 1.0, factor), 0.0, 1.0);
    vec2 d = abs(f - 0.5);
    bool inside = coverage > 0.02 && max(d.x, d.y) <= 0.5 * coverage;

    if (inside) {
      gl_FragColor = vec4(avgColor, 1.0);
    } else if (uEmptySpace == 1) {
      gl_FragColor = vec4(0.0470588, 0.0509804, 0.0627451, 1.0);
    } else if (uEmptySpace == 2) {
      gl_FragColor = vec4(texture2D(tScene, vUv).rgb, 1.0);
    } else {
      gl_FragColor = vec4(avgColor * 0.72, 1.0);
    }
  }
`,qe=`
  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;
  varying vec3 vWorldNormal;
  varying vec2 vTexUv;
  varying float vInstanceId;
  uniform vec4 uMapTransform;

  void main() {
    #ifdef USE_INSTANCING
      vInstanceId = float(gl_InstanceID) + 1.0;
      vec4 instPos = instanceMatrix * vec4(position, 1.0);
      vec3 instNorm = mat3(instanceMatrix) * normal;
    #else
      vInstanceId = 0.0;
      vec4 instPos = vec4(position, 1.0);
      vec3 instNorm = normal;
    #endif
    vec3 objScale = vec3(
      length(modelMatrix[0].xyz),
      length(modelMatrix[1].xyz),
      length(modelMatrix[2].xyz)
    );
    vLocalPos = instPos.xyz * max(objScale, vec3(0.001));
    vLocalNormal = instNorm;
    vWorldNormal = normalize(mat3(modelMatrix) * instNorm);
    vTexUv = uv * uMapTransform.xy + uMapTransform.zw;
    gl_Position = projectionMatrix * modelViewMatrix * instPos;
  }
`,$e=`
  precision highp float;
  layout(location = 0) out vec4 outAnchor;
  layout(location = 1) out vec4 outSurface;

  uniform float uObjectId;
  uniform float uMetalness;
  uniform float uRoughness;
  uniform float uHasMetalnessMap;
  uniform float uHasRoughnessMap;
  uniform sampler2D tMetalnessMap;
  uniform sampler2D tRoughnessMap;

  varying vec3 vLocalPos;
  varying vec3 vLocalNormal;
  varying vec3 vWorldNormal;
  varying vec2 vTexUv;
  varying float vInstanceId;

  vec2 octEncode(vec3 n) {
    n /= (abs(n.x) + abs(n.y) + abs(n.z) + 1e-6);
    if (n.z < 0.0) {
      vec2 s = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
      n.xy = (1.0 - abs(n.yx)) * s;
    }
    return n.xy * 0.5 + 0.5;
  }

  void main() {
    vec3 ln = normalize(vLocalNormal);
    vec3 an = abs(ln);
    vec2 triUv;
    float faceHash;
    if (an.x >= an.y && an.x >= an.z) {
      triUv = vLocalPos.zy;
      faceHash = ln.x >= 0.0 ? 0.16 : 0.32;
    } else if (an.y >= an.z) {
      triUv = vLocalPos.xz;
      faceHash = ln.y >= 0.0 ? 0.48 : 0.64;
    } else {
      triUv = vLocalPos.xy;
      faceHash = ln.z >= 0.0 ? 0.80 : 0.96;
    }

    float objId = uObjectId;
    if (vInstanceId > 0.0) {
      objId = 0.05 + 0.95 * fract(uObjectId + vInstanceId * 0.1371);
    }

    float metal = uMetalness;
    if (uHasMetalnessMap > 0.5) {
      metal *= texture2D(tMetalnessMap, vTexUv).b;
    }
    float rough = uRoughness;
    if (uHasRoughnessMap > 0.5) {
      rough *= texture2D(tRoughnessMap, vTexUv).g;
    }

    vec3 wn = normalize(vWorldNormal);
    outAnchor = vec4(triUv, objId, faceHash);
    outSurface = vec4(octEncode(wn), clamp(metal, 0.0, 1.0), clamp(rough, 0.0, 1.0));
  }
`,Ze=`
  precision highp float;
  uniform sampler2D tAnchor;
  uniform sampler2D tSurface;
  uniform sampler2D tScene;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform int uStyle;
  varying vec2 vUv;

  vec3 octDecode(vec2 f) {
    f = f * 2.0 - 1.0;
    vec3 n = vec3(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
    if (n.z < 0.0) {
      vec2 s = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
      n.xy = (1.0 - abs(n.yx)) * s;
    }
    return normalize(n);
  }

  float lumAt(vec2 uv) {
    return dot(texture2D(tScene, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
  }

  void main() {
    vec4 aC = texture2D(tAnchor, vUv);
    vec4 sC = texture2D(tSurface, vUv);
    vec3 nC = aC.z > 0.01 ? octDecode(sC.xy) : vec3(0.0, 0.0, 1.0);
    float dC = texture2D(tDepth, vUv).r;

    vec2 dx = vec2(uTexel.x, 0.0);
    vec2 dy = vec2(0.0, uTexel.y);

    vec4 aL = texture2D(tAnchor, vUv - dx);
    vec4 aR = texture2D(tAnchor, vUv + dx);
    vec4 aD = texture2D(tAnchor, vUv - dy);
    vec4 aU = texture2D(tAnchor, vUv + dy);

    float dL = texture2D(tDepth, vUv - dx).r;
    float dR = texture2D(tDepth, vUv + dx).r;
    float dD = texture2D(tDepth, vUv - dy).r;
    float dU = texture2D(tDepth, vUv + dy).r;

    // Ignore closer foreground occluders when shading background pixels so silhouettes don't cast halos outward.
    bool occL = abs(aL.z - aC.z) > 0.025 && dL < dC;
    bool occR = abs(aR.z - aC.z) > 0.025 && dR < dC;
    bool occD = abs(aD.z - aC.z) > 0.025 && dD < dC;
    bool occU = abs(aU.z - aC.z) > 0.025 && dU < dC;

    vec4 eL = occL ? aC : aL;
    vec4 eR = occR ? aC : aR;
    vec4 eD = occD ? aC : aD;
    vec4 eU = occU ? aC : aU;

    vec3 nL = eL.z > 0.01 ? octDecode(texture2D(tSurface, occL ? vUv : vUv - dx).xy) : nC;
    vec3 nR = eR.z > 0.01 ? octDecode(texture2D(tSurface, occR ? vUv : vUv + dx).xy) : nC;
    vec3 nD = eD.z > 0.01 ? octDecode(texture2D(tSurface, occD ? vUv : vUv - dy).xy) : nC;
    vec3 nU = eU.z > 0.01 ? octDecode(texture2D(tSurface, occU ? vUv : vUv + dy).xy) : nC;

    float edL = occL ? dC : dL;
    float edR = occR ? dC : dR;
    float edD = occD ? dC : dD;
    float edU = occU ? dC : dU;

    float lumC = lumAt(vUv);
    float idEdgeX = abs(eR.z - eL.z) + abs(eR.w - eL.w) * 0.5;
    float idEdgeY = abs(eU.z - eD.z) + abs(eU.w - eD.w) * 0.5;
    float normEdgeX = 1.0 - max(0.0, dot(nL, nR));
    float normEdgeY = 1.0 - max(0.0, dot(nD, nU));
    float depthEdgeX = abs(edR - edL) * 40.0;
    float depthEdgeY = abs(edU - edD) * 40.0;
    float lumEdgeX = abs((occR ? lumC : lumAt(vUv + dx)) - (occL ? lumC : lumAt(vUv - dx)));
    float lumEdgeY = abs((occU ? lumC : lumAt(vUv + dy)) - (occD ? lumC : lumAt(vUv - dy)));

    vec2 grad = vec2(
      step(0.025, idEdgeX) * 2.0 + normEdgeX * 1.5 + depthEdgeX + lumEdgeX * (uStyle == 1 ? 1.5 : 0.75),
      step(0.025, idEdgeY) * 2.0 + normEdgeY * 1.5 + depthEdgeY + lumEdgeY * (uStyle == 1 ? 1.5 : 0.75)
    );
    float edgeStrength = clamp(length(grad), 0.0, 1.0);
    float rimMask = clamp(step(0.025, idEdgeX + idEdgeY) + (normEdgeX + normEdgeY) * 0.6, 0.0, 1.0);

    // Tangent perpendicular to edge gradient (locked into upper half-plane for smooth averaging).
    vec2 tangent = edgeStrength > 0.08 ? normalize(vec2(-grad.y, grad.x) + vec2(1e-5, 0.0)) : vec2(1.0, 0.0);
    if (tangent.y < 0.0 || (abs(tangent.y) < 1e-4 && tangent.x < 0.0)) tangent = -tangent;

    // Detail metric drives piece size between minPieceSize and maxPieceSize.
    float detail = clamp(edgeStrength * 0.8 + (lumEdgeX + lumEdgeY) * 1.6, 0.0, 1.0);
    gl_FragColor = vec4(tangent * 0.5 + 0.5, detail, rimMask);
  }
`,Je=`
  precision highp float;
  uniform sampler2D tFlow;
  uniform sampler2D tAnchor;
  uniform vec2 uTexel;
  uniform float uStepPx;
  uniform int uStyle;
  varying vec2 vUv;

  void main() {
    vec4 centerFlow = texture2D(tFlow, vUv);
    float centerId = texture2D(tAnchor, vUv).z;
    vec2 accT = vec2(0.0);
    float accW = 0.0;
    float accDetail = centerFlow.z * 0.5;
    float detailW = 0.5;

    vec2 refT = centerFlow.xy * 2.0 - 1.0;

    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 off = vec2(float(i), float(j)) * uStepPx * uTexel;
        vec2 uv = clamp(vUv + off, uTexel * 0.5, 1.0 - uTexel * 0.5);
        float nid = texture2D(tAnchor, uv).z;
        float sameObj = 1.0 - step(0.025, abs(nid - centerId));
        vec4 nf = texture2D(tFlow, uv);
        vec2 t = nf.xy * 2.0 - 1.0;
        // Align hemisphere before averaging to avoid 180-deg cancellation.
        if (dot(t, refT) < 0.0) t = -t;
        float w = (i == 0 && j == 0 ? 1.5 : 1.0) * sameObj * (0.25 + nf.z);
        accT += t * w;
        accW += w;
        accDetail += nf.z * sameObj * 0.5;
        detailW += sameObj * 0.5;
      }
    }

    vec2 outT = accW > 1e-4 ? normalize(accT / accW) : refT;
    // Calm style gently relaxes flat interior areas toward axis alignment.
    if (uStyle == 0 && centerFlow.z < 0.2) {
      vec2 axis = abs(outT.x) >= abs(outT.y) ? vec2(sign(outT.x), 0.0) : vec2(0.0, sign(outT.y));
      outT = normalize(mix(outT, axis, 0.35));
    }
    if (outT.y < 0.0 || (abs(outT.y) < 1e-4 && outT.x < 0.0)) outT = -outT;
    gl_FragColor = vec4(outT * 0.5 + 0.5, clamp(accDetail / max(detailW, 1e-4), 0.0, 1.0), centerFlow.w);
  }
`,Ke=`
  precision highp float;
  uniform sampler2D tScene;
  uniform sampler2D tAnchor;
  uniform sampler2D tSurface;
  uniform sampler2D tFlow;
  uniform sampler2D tDepth;

  uniform vec2 uTexel;
  uniform vec2 uResolution;
  uniform float uScaleRatio;
  uniform int uEmptySpace;
  uniform int uStyle;
  uniform float uMinPieceSize;
  uniform float uMaxPieceSize;
  uniform float uRaised;
  uniform float uLineDarkness;
  uniform float uShadeVariety;
  uniform float uUnevenness;
  uniform int uSearchMode; // 1 = 3x3 (high/med), 0 = 2x2 (low)
  uniform int uSpecMode;   // 2 = GGX (high), 1 = Blinn (med), 0 = cheap (low)

  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  uniform vec3 uCamPos;
  uniform vec3 uAmbientLight;
  uniform int uLightCount;
  uniform vec3 uLightPosDir[${b}];
  uniform vec3 uLightColor[${b}];
  uniform int uLightType[${b}];
  uniform float uLightRange[${b}];

  varying vec2 vUv;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 octDecode(vec2 f) {
    f = f * 2.0 - 1.0;
    vec3 n = vec3(f.x, f.y, 1.0 - abs(f.x) - abs(f.y));
    if (n.z < 0.0) {
      vec2 s = vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
      n.xy = (1.0 - abs(n.yx)) * s;
    }
    return normalize(n);
  }

  float ggxDistribution(float NdotH, float rough) {
    float a = rough * rough;
    float a2 = a * a;
    float d = (NdotH * NdotH) * (a2 - 1.0) + 1.0;
    return a2 / (3.14159265 * d * d + 1e-5);
  }

  void main() {
    vec4 anchor = texture2D(tAnchor, vUv);
    vec4 surface = texture2D(tSurface, vUv);
    vec4 flow = texture2D(tFlow, vUv);
    float depth = texture2D(tDepth, vUv).r;

    // Background / sky: fallback cleanly to screen-locked mosaic or sharp/dark if no geometry.
    bool hasGeo = anchor.z > 0.01;
    vec2 screenT = flow.xy * 2.0 - 1.0;
    float rimMask = flow.w;

    // Steady piece scale avoids radial zoom speckles when detail changes near silhouettes.
    float basePiecePx = max(2.0, mix(uMaxPieceSize, uMinPieceSize, 0.35) * uScaleRatio);

    // Build boundary-safe derivatives of object-local triplanar UV (never crossing objectId/faceHash).
    vec2 triUv = anchor.xy;
    vec2 dx = vec2(uTexel.x, 0.0);
    vec2 dy = vec2(0.0, uTexel.y);
    vec4 aL = texture2D(tAnchor, vUv - dx);
    vec4 aR = texture2D(tAnchor, vUv + dx);
    vec4 aD = texture2D(tAnchor, vUv - dy);
    vec4 aU = texture2D(tAnchor, vUv + dy);
    bool sameL = abs(aL.z - anchor.z) < 0.025 && abs(aL.w - anchor.w) < 0.05;
    bool sameR = abs(aR.z - anchor.z) < 0.025 && abs(aR.w - anchor.w) < 0.05;
    bool sameD = abs(aD.z - anchor.z) < 0.025 && abs(aD.w - anchor.w) < 0.05;
    bool sameU = abs(aU.z - anchor.z) < 0.025 && abs(aU.w - anchor.w) < 0.05;

    vec2 dUdx = (sameL && sameR) ? (aR.xy - aL.xy) * 0.5
      : (sameR ? (aR.xy - triUv) : (sameL ? (triUv - aL.xy) : vec2(0.004, 0.0)));
    vec2 dUdy = (sameD && sameU) ? (aU.xy - aD.xy) * 0.5
      : (sameU ? (aU.xy - triUv) : (sameD ? (triUv - aD.xy) : vec2(0.0, 0.004)));
    float uvPerPx = max(1e-4, length(vec2(length(dUdx), length(dUdy))) * 0.7071);

    // Project screen-space flow tangent into object-local UV tangent so rows follow outlines!
    vec2 localT = dUdx * screenT.x + dUdy * screenT.y;
    float localTLen = length(localT);
    vec2 flowAxis = localTLen > 1e-6 ? localT / localTLen : vec2(1.0, 0.0);

    // Scale object-local UV so one unit equals basePiecePx at current surface foreshortening,
    // while keeping coordinates strictly anchored to object-local space (zero camera crawl).
    float worldStep = max(0.015, uvPerPx * basePiecePx);
    vec2 pSpace = hasGeo ? (triUv / worldStep) : (gl_FragCoord.xy / basePiecePx);
    vec2 flowRot = hasGeo ? flowAxis : screenT;
    vec2 flowRotP = vec2(-flowRot.y, flowRot.x);

    // Anisotropic stretch: rectangular tiles along flow (applied to local diff so curving flow never speckles).
    float aniso = uStyle == 1 ? 1.45 : 1.25;
    float jitterAmt = clamp(uUnevenness * (uStyle == 1 ? 1.15 : 0.85), 0.0, 0.95);
    vec2 baseCell = floor(pSpace);

    float d1 = 1e6;
    float d2 = 1e6;
    vec2 bestCell = baseCell;
    vec2 bestCenter = baseCell + 0.5;
    vec2 bestVec = vec2(0.0);
    vec2 secondVec = vec2(0.0);

    int minOff = uSearchMode == 1 ? -1 : 0;
    int maxOff = 1;

    for (int j = -1; j <= 1; j++) {
      if (j < minOff || j > maxOff) continue;
      for (int i = -1; i <= 1; i++) {
        if (i < minOff || i > maxOff) continue;
        vec2 cell = baseCell + vec2(float(i), float(j));
        vec2 h = hash22(cell + anchor.w * 17.0);
        vec2 center = cell + 0.5 + (h - 0.5) * 0.65 * jitterAmt;
        vec2 diff = pSpace - center;
        vec2 dFlow = vec2(dot(diff, flowRot) / aniso, dot(diff, flowRotP));
        float dist = length(dFlow);
        if (dist < d1) {
          d2 = d1;
          secondVec = bestVec;
          d1 = dist;
          bestVec = dFlow;
          bestCell = cell;
          bestCenter = center;
        } else if (dist < d2) {
          d2 = dist;
          secondVec = dFlow;
        }
      }
    }

    float edgeDist = d2 - d1;
    vec2 deltaUv = (bestCenter - pSpace) * worldStep;

    // Map cell center back to screen UV using local Jacobian, clamped to same objectId to prevent bleeding/black holes.
    float det = dUdx.x * dUdy.y - dUdx.y * dUdy.x;
    vec2 sampleOffsetPx = abs(det) > 1e-8
      ? vec2(dUdy.y * deltaUv.x - dUdy.x * deltaUv.y, -dUdx.y * deltaUv.x + dUdx.x * deltaUv.y) / det
      : vec2(0.0);
    sampleOffsetPx = clamp(sampleOffsetPx, vec2(-basePiecePx * 0.75), vec2(basePiecePx * 0.75));
    vec2 centerUv = clamp(vUv + sampleOffsetPx * uTexel, uTexel * 0.5, 1.0 - uTexel * 0.5);

    vec4 centerAnchor = texture2D(tAnchor, centerUv);
    bool sameObject = !hasGeo || abs(centerAnchor.z - anchor.z) < 0.025;
    vec3 tileColor = texture2D(tScene, sameObject ? centerUv : vUv).rgb;

    // Shade variety + occasional bright flecks (matching reference mosaics).
    float cellRand = hash12(bestCell + anchor.w * 31.0);
    float shade = 1.0 + (cellRand - 0.5) * 0.28 * uShadeVariety;
    float fleck = step(0.965, hash12(bestCell * 2.13 + 7.7)) * uShadeVariety * 0.16;
    tileColor = clamp(tileColor * shade + fleck, 0.0, 1.0);

    // Calm style adds a subtle lighter rim around object silhouettes.
    if (uStyle == 0 && hasGeo) {
      tileColor = mix(tileColor, min(tileColor * 1.18 + 0.06, vec3(1.0)), rimMask * 0.35);
    }

    // Grout line width & darkness.
    float lineWidth = mix(0.055, 0.125, uLineDarkness) * (uStyle == 1 ? 1.25 : 0.9);
    float groutMask = 1.0 - smoothstep(lineWidth * 0.65, lineWidth * 1.35, edgeDist);

    // Raised pieces: scene-light bevel + material-driven specular.
    if (uRaised > 0.5 && hasGeo) {
      vec3 worldN = octDecode(surface.xy);
      float metalness = surface.z;
      float roughness = surface.w;

      // Analytic bevel gradient pointing toward nearest tile seam.
      vec2 grad2d = normalize((bestVec / (d1 + 1e-4)) - (secondVec / (d2 + 1e-4)) + vec2(1e-5));
      // Build tangent basis around worldN using camera up/right approximation.
      vec3 upRef = abs(worldN.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      vec3 tanX = normalize(cross(upRef, worldN));
      vec3 tanY = cross(worldN, tanX);

      float bevelZone = 1.0 - smoothstep(lineWidth, lineWidth + 0.24, edgeDist);
      vec3 nPiece = normalize(worldN + (tanX * grad2d.x + tanY * grad2d.y) * bevelZone * 0.65);

      // Reconstruct worldPos and view vector V from depth.
      vec4 ndc = vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      vec4 viewPos = uInvProj * ndc;
      viewPos /= max(abs(viewPos.w), 1e-5);
      vec3 worldPos = (uCamWorld * viewPos).xyz;
      vec3 V = normalize(uCamPos - worldPos);

      vec3 bevelLight = uAmbientLight;
      vec3 flatLight = uAmbientLight;
      vec3 specAccum = vec3(0.0);

      vec3 F0 = mix(vec3(0.04), tileColor, metalness);
      float effRough = clamp(roughness, 0.06, 1.0);
      // Fully rough non-metals (roughness >= 0.95, metalness <= 0.05) get zero glints.
      float specMask = mix(smoothstep(0.95, 0.65, roughness), 1.0, metalness);

      for (int i = 0; i < ${b}; i++) {
        if (i >= uLightCount) break;
        vec3 L;
        float atten = 1.0;
        if (uLightType[i] == 0) {
          L = normalize(uLightPosDir[i]);
        } else {
          vec3 toLight = uLightPosDir[i] - worldPos;
          float distL = length(toLight);
          L = toLight / max(distL, 1e-4);
          if (uLightRange[i] > 0.0) {
            float f = clamp(1.0 - distL / uLightRange[i], 0.0, 1.0);
            atten = f * f;
          } else {
            atten = 1.0 / (1.0 + 0.09 * distL * distL);
          }
        }
        vec3 lCol = uLightColor[i] * atten;
        float nDotL = max(dot(nPiece, L), 0.0);
        float nDotLFlat = max(dot(worldN, L), 0.0);
        bevelLight += lCol * nDotL;
        flatLight += lCol * nDotLFlat;

        if (specMask > 0.001 && nDotL > 0.0) {
          vec3 H = normalize(L + V);
          float NdotH = max(dot(nPiece, H), 0.0);
          float VdotH = max(dot(V, H), 0.0);
          vec3 F = F0 + (1.0 - F0) * pow(1.0 - VdotH, 5.0);
          if (uSpecMode == 2) {
            float D = ggxDistribution(NdotH, effRough);
            specAccum += lCol * F * D * 0.28 * nDotL * specMask;
          } else if (uSpecMode == 1) {
            float shininess = mix(128.0, 6.0, effRough * effRough);
            float spec = pow(NdotH, shininess) * (shininess * 0.02 + 0.15);
            specAccum += lCol * F * spec * nDotL * specMask;
          } else {
            float spec = pow(NdotH, 16.0) * 0.35;
            specAccum += lCol * F * spec * nDotL * specMask;
          }
        }
      }

      // Modulate tile by bevel edge lighting difference so toggling a lamp visibly changes edges.
      float bevelRatio = clamp(dot(bevelLight, vec3(0.333)) / max(dot(flatLight, vec3(0.333)), 0.08), 0.45, 1.65);
      tileColor = clamp(tileColor * mix(1.0, bevelRatio, bevelZone * 0.85) + specAccum, 0.0, 1.0);
    }

    // Grout / empty space composition.
    vec3 groutColor;
    if (uEmptySpace == 1) {
      groutColor = vec3(0.0470588, 0.0509804, 0.0627451);
    } else if (uEmptySpace == 2) {
      groutColor = texture2D(tScene, vUv).rgb;
    } else {
      float darkFactor = mix(0.82, 0.22, uLineDarkness) * (uStyle == 1 ? 0.72 : 1.0);
      groutColor = tileColor * darkFactor;
    }

    vec3 finalColor = mix(tileColor, groutColor, groutMask);
    gl_FragColor = vec4(finalColor, 1.0);
  }
`;function et(a){let t=new ae(1,1,{depthBuffer:!0,minFilter:$,magFilter:$});return t.isXRRenderTarget=!0,t.texture.colorSpace=a?.outputColorSpace??"srgb",t.texture.internalFormat="RGBA8",t}function tt(a){let t=new ae(1,1,{count:2,depthBuffer:!0,minFilter:Z,magFilter:Z,...a?{type:ue}:{}});return t.depthTexture=new Te(1,1),t.depthTexture.minFilter=Z,t.depthTexture.magFilter=Z,t}function Re(a){return new ae(1,1,{depthBuffer:!1,minFilter:$,magFilter:$,wrapS:ce,wrapT:ce,...a?{type:ue}:{}})}function at(a){return .05+.95*(((Number(a?.id)||1)*2654435761>>>0)/4294967295)}function Fe({renderer:a,settings:t={},upstream:s=null,width:i=1,height:u=1,pixelRatio:M=1,quality:n="high"}={}){let o=Pe(t),C=re(n),f=s??null,v=Math.max(1,i),g=Math.max(1,u),d=Math.max(.1,M),x=0,y=0,z=!1,le=Ye(a),Ae=new te(0,0,0),ge=new te,D=new X({uniforms:{tScene:{value:null},uTexel:{value:new Y(1,1)},uCellPx:{value:me(o.size,g,d)},uEmptySpace:{value:J[o.emptySpace]},uMinShape:{value:o.minShape},uShapeContrast:{value:o.shapeContrast}},vertexShader:oe,fragmentShader:Qe,depthTest:!1,depthWrite:!1}),k=null,L=null,R=null,c=null,_=ze(null,b),xe=new fe,ye=new fe,Se=new B;function Ee(){if(c)return;let l=de[C];k=new X({glslVersion:"300 es",uniforms:{uObjectId:{value:.5},uMetalness:{value:0},uRoughness:{value:1},uHasMetalnessMap:{value:0},uHasRoughnessMap:{value:0},tMetalnessMap:{value:null},tRoughnessMap:{value:null},uMapTransform:{value:[1,1,0,0]}},vertexShader:qe,fragmentShader:$e,blending:we}),k.onBeforeRender=(e,w,p,V,F,G)=>{let T=Array.isArray(F?.material)?F.material[G?.materialIndex??0]:F?.material,h=k.uniforms;h.uObjectId.value=at(F),h.uMetalness.value=Number.isFinite(T?.metalness)?T.metalness:0,h.uRoughness.value=Number.isFinite(T?.roughness)?T.roughness:1;let A=T?.metalnessMap??null,I=T?.roughnessMap??null;h.uHasMetalnessMap.value=A?1:0,h.uHasRoughnessMap.value=I?1:0,h.tMetalnessMap.value=A,h.tRoughnessMap.value=I;let E=I??A??T?.map;E?.repeat&&E?.offset?h.uMapTransform.value=[E.repeat.x,E.repeat.y,E.offset.x,E.offset.y]:h.uMapTransform.value=[1,1,0,0],k.uniformsNeedUpdate=!0},L=new X({uniforms:{tAnchor:{value:null},tSurface:{value:null},tScene:{value:null},tDepth:{value:null},uTexel:{value:new Y(1,1)},uStyle:{value:H[o.style]}},vertexShader:oe,fragmentShader:Ze,depthTest:!1,depthWrite:!1}),R=new X({uniforms:{tFlow:{value:null},tAnchor:{value:null},uTexel:{value:new Y(1,1)},uStepPx:{value:2},uStyle:{value:H[o.style]}},vertexShader:oe,fragmentShader:Je,depthTest:!1,depthWrite:!1}),c=new X({uniforms:{tScene:{value:null},tAnchor:{value:null},tSurface:{value:null},tFlow:{value:null},tDepth:{value:null},uTexel:{value:new Y(1,1)},uResolution:{value:new Y(1,1)},uScaleRatio:{value:g/800*d},uEmptySpace:{value:J[o.emptySpace]},uStyle:{value:H[o.style]},uMinPieceSize:{value:o.minPieceSize},uMaxPieceSize:{value:o.maxPieceSize},uRaised:{value:o.raised?1:0},uLineDarkness:{value:o.lineDarkness},uShadeVariety:{value:o.shadeVariety},uUnevenness:{value:o.unevenness},uSearchMode:{value:l.searchMode},uSpecMode:{value:l.specMode},uInvProj:{value:xe},uCamWorld:{value:ye},uCamPos:{value:Se},uAmbientLight:{value:_.ambient},uLightCount:{value:0},uLightPosDir:{value:_.posDir},uLightColor:{value:_.color},uLightType:{value:_.type},uLightRange:{value:_.range}},vertexShader:oe,fragmentShader:Ke,depthTest:!1,depthWrite:!1})}let W=new Ce(new Ue(2,2),D);W.frustumCulled=!1;let Q=new Le;Q.add(W);let K=new De,P=null,m=null,O=null,q=null;function be(){m?.depthTexture?.dispose?.(),m?.dispose(),O?.dispose(),q?.dispose(),m=null,O=null,q=null}function ne(){if(P?.dispose(),P=et(a),D.uniforms.tScene.value=P.texture,be(),o.followShapes){Ee(),m=tt(le),O=Re(le),q=Re(le);let l=m.textures?.[0]??m.texture,e=m.textures?.[1]??m.texture;L.uniforms.tAnchor.value=l,L.uniforms.tSurface.value=e,L.uniforms.tScene.value=P.texture,L.uniforms.tDepth.value=m.depthTexture,R.uniforms.tAnchor.value=l,c.uniforms.tScene.value=P.texture,c.uniforms.tAnchor.value=l,c.uniforms.tSurface.value=e,c.uniforms.tDepth.value=m.depthTexture}x=0,y=0,ie(v,g,d)}function ie(l,e,w=d){if(z)return;v=Math.max(1,l),g=Math.max(1,e),d=Math.max(.1,w),D.uniforms.uCellPx.value=me(o.size,g,d),c&&(c.uniforms.uScaleRatio.value=Math.max(.25,g/800*d)),f?.setSize?.(v,g,d);let p=Math.max(1,Math.round(v*d)),V=Math.max(1,Math.round(g*d));p===x&&V===y||(x=p,y=V,P.setSize(x,y),D.uniforms.uTexel.value.set(1/x,1/y),o.followShapes&&m&&(m.setSize(x,y),O.setSize(x,y),q.setSize(x,y),L.uniforms.uTexel.value.set(1/x,1/y),R.uniforms.uTexel.value.set(1/x,1/y),c.uniforms.uTexel.value.set(1/x,1/y),c.uniforms.uResolution.value.set(x,y)))}function Me(){if(D.uniforms.uEmptySpace.value=J[o.emptySpace],D.uniforms.uCellPx.value=me(o.size,g,d),D.uniforms.uMinShape.value=o.minShape,D.uniforms.uShapeContrast.value=o.shapeContrast,c){let l=de[C];L.uniforms.uStyle.value=H[o.style],R.uniforms.uStyle.value=H[o.style];let e=c.uniforms;e.uEmptySpace.value=J[o.emptySpace],e.uStyle.value=H[o.style],e.uMinPieceSize.value=o.minPieceSize,e.uMaxPieceSize.value=o.maxPieceSize,e.uRaised.value=o.raised?1:0,e.uLineDarkness.value=o.lineDarkness,e.uShadeVariety.value=o.shadeVariety,e.uUnevenness.value=o.unevenness,e.uSearchMode.value=l.searchMode,e.uSpecMode.value=l.specMode,e.uScaleRatio.value=Math.max(.25,g/800*d)}}function Ne(l={}){if(z)return;let e=o.followShapes,w=Pe(l);Object.assign(o,w),o.followShapes!==e&&ne(),Me()}function je(l){if(z)return;let e=re(l);e!==C&&(C=e,Me())}function ke(l){f=l??null,z||f?.setSize?.(v,g,d)}ne();function _e(l,e,w){let p=e.background,V=e.fog,F=e.overrideMaterial,G=l.shadowMap?.autoUpdate,T=l.autoClear,h=l.getClearAlpha?.()??1;l.getClearColor?.(ge);try{e.background=null,e.fog=null,e.overrideMaterial=k,l.shadowMap&&(l.shadowMap.autoUpdate=!1),l.autoClear=!1,l.setRenderTarget(m),l.setClearColor?.(Ae,0),l.clear?.(!0,!0,!1),l.render(e,w)}finally{e.background=p,e.fog=V,e.overrideMaterial=F,l.shadowMap&&G!==void 0&&(l.shadowMap.autoUpdate=G),l.autoClear=T,l.setClearColor?.(ge,h)}}return{pipeline:{setSize:ie,restore(){z||(f?.restore?.(),ne())},render(l){if(z)return;let{renderer:e=a,scene:w,camera:p,width:V=v,height:F=g,pixelRatio:G=d}=l;ie(V,F,G);let T=e.toneMapping,h=e.getRenderTarget();try{if(f?.renderToTarget?f.renderToTarget(l,P):(e.setRenderTarget(P),e.render(w,p)),!o.followShapes){W.material=D,e.toneMapping=ve,e.setRenderTarget(null),e.render(Q,K);return}_e(e,w,p),e.toneMapping=ve,W.material=L,e.setRenderTarget(O),e.render(Q,K);let A=O,I=q,{flowPasses:E,maxLights:We}=de[C];for(let ee=0;ee<E;ee++){R.uniforms.tFlow.value=A.texture,R.uniforms.uStepPx.value=ee===0?2:ee===1?4:8,W.material=R,e.setRenderTarget(I),e.render(Q,K);let Ve=A;A=I,I=Ve}p?.projectionMatrixInverse&&xe.copy(p.projectionMatrixInverse),p?.matrixWorld&&ye.copy(p.matrixWorld),p?.getWorldPosition?.(Se),ze(w,We,_),c.uniforms.tFlow.value=A.texture,c.uniforms.uLightCount.value=_.count,W.material=c,e.setRenderTarget(null),e.render(Q,K)}finally{e.toneMapping=T,e.setRenderTarget(h)}}},settings:o,get quality(){return C},uniforms:D.uniforms,get step2Uniforms(){return c?.uniforms??null},get gBufferUniforms(){return k?.uniforms??null},set:Ne,setQuality:je,setUpstream:ke,dispose(){z||(z=!0,P?.dispose(),be(),W.geometry.dispose(),D.dispose(),k?.dispose(),L?.dispose(),R?.dispose(),c?.dispose())}}}function he(a){return!!(a?.pleria&&typeof a.pleria=="object"&&!Array.isArray(a.pleria))}function ot({viewport:a,scene:t,warn:s,quality:i}){let u=t?.settings?.look??{};if(!he(u))return{set({look:n}={}){return!he(n)},setQuality(){},setUpstream(){},dispose(){}};let M=null;try{let n=a?.pipeline?.renderToTarget?a.pipeline:null,o=re(i??t?.settings?.quality);M=Fe({renderer:a?.renderer,settings:u.pleria,upstream:n,quality:o})}catch(n){return s?.(`Pleria could not be made, so the picture is drawn without it. ${n?.message??""}`.trim()),{set(){return!0},setQuality(){},setUpstream(){},dispose(){}}}return{pipeline:M.pipeline,set({look:n}={}){return he(n)?(M.set(n.pleria),!0):!1},setQuality(n){M.setQuality(n)},setUpstream(n){M.setUpstream(n)},dispose(){M.dispose()}}}return Xe(rt);})();
return part;
};
