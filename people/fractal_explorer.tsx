import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Settings2, RotateCcw, Info, Activity, Maximize, Zap, Trees, Link, Flame, Snowflake, Network, Grid3X3, Orbit, Compass, Layers, Wind, Triangle, Hexagon, Square, Box, Beaker, Target, Crosshair, Leaf, Sun, Scan } from 'lucide-react';

// --- GESTURE HOOK FOR CANVAS ---
const useCanvasGestures = (canvasRef, onPan, onZoom, onClick) => {
  const [isInteracting, setIsInteracting] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let pointers = [];
    let lastCenter = null;
    let lastDist = null;
    let clickStart = null; 

    const updateGestures = (pts) => {
      if (pts.length === 1) {
        lastCenter = { x: pts[0].x, y: pts[0].y };
        lastDist = null;
      } else if (pts.length === 2) {
        lastCenter = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        lastDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    };

    const handlePointerDown = (e) => {
      e.preventDefault();
      setIsInteracting(true);
      pointers.push({ id: e.pointerId, x: e.clientX, y: e.clientY });
      
      if (pointers.length === 1) {
        clickStart = { x: e.clientX, y: e.clientY, time: Date.now() };
      } else {
        clickStart = null; 
      }
      updateGestures(pointers);
    };

    const handlePointerMove = (e) => {
      e.preventDefault();
      const idx = pointers.findIndex(p => p.id === e.pointerId);
      if (idx === -1) return;
      pointers[idx] = { id: e.pointerId, x: e.clientX, y: e.clientY };

      if (clickStart && Math.hypot(e.clientX - clickStart.x, e.clientY - clickStart.y) > 5) {
        clickStart = null;
      }

      if (pointers.length === 1 && lastCenter) {
        const dx = pointers[0].x - lastCenter.x;
        const dy = pointers[0].y - lastCenter.y;
        onPan(dx, dy);
        lastCenter = { x: pointers[0].x, y: pointers[0].y };
      } else if (pointers.length === 2 && lastCenter && lastDist) {
        const newCenter = { x: (pointers[0].x + pointers[1].x) / 2, y: (pointers[0].y + pointers[1].y) / 2 };
        const newDist = Math.hypot(pointers[0].x - pointers[1].x, pointers[0].y - pointers[1].y);
        
        const zoomDelta = newDist / lastDist;
        const dx = newCenter.x - lastCenter.x;
        const dy = newCenter.y - lastCenter.y;

        onZoom(zoomDelta, newCenter.x, newCenter.y);
        if (dx !== 0 || dy !== 0) onPan(dx, dy);

        lastCenter = newCenter;
        lastDist = newDist;
      }
    };

    const handlePointerUp = (e) => {
      if (clickStart && pointers.length === 1) {
        const timeElapsed = Date.now() - clickStart.time;
        if (timeElapsed < 300) {
          onClick && onClick(e.clientX, e.clientY);
        }
      }

      pointers = pointers.filter(p => p.id !== e.pointerId);
      updateGestures(pointers);
      if (pointers.length === 0) {
        clickStart = null;
        setIsInteracting(false);
      }
    };

    // Wheel zoom follows how far the wheel actually moved and eases toward its
    // target, so a mouse notch glides and a trackpad's many small events add up
    // to a sensible amount instead of a fixed jump each.
    const WHEEL_ZOOM_PER_PIXEL = 0.001;  // a 100px mouse notch is about 10%
    const PINCH_ZOOM_PER_PIXEL = 0.01;   // trackpad pinch arrives as small ctrl+wheel deltas
    const WHEEL_EASE_MS = 60;
    let wheelTimeout;
    let wheelFrame = null;
    let wheelLastTime = null;
    let pendingLogZoom = 0;
    let wheelPoint = { x: 0, y: 0 };

    const keepInteracting = () => {
      clearTimeout(wheelTimeout);
      wheelTimeout = setTimeout(() => setIsInteracting(false), 200);
    };

    const stepWheelZoom = (now) => {
      const dt = wheelLastTime === null ? 16 : Math.min(50, Math.max(0, now - wheelLastTime));
      wheelLastTime = now;
      let step = pendingLogZoom * (1 - Math.exp(-dt / WHEEL_EASE_MS));
      if (Math.abs(pendingLogZoom - step) < 0.0005) step = pendingLogZoom;
      pendingLogZoom -= step;
      onZoom(Math.exp(step), wheelPoint.x, wheelPoint.y);
      keepInteracting();
      if (pendingLogZoom !== 0) {
        wheelFrame = requestAnimationFrame(stepWheelZoom);
      } else {
        wheelFrame = null;
        wheelLastTime = null;
      }
    };

    const handleWheel = (e) => {
      e.preventDefault();
      const pixelsPerUnit = e.deltaMode === 1 ? 100 / 3 : e.deltaMode === 2 ? canvas.clientHeight : 1;
      const delta = e.deltaY * pixelsPerUnit;
      if (delta === 0) return;

      setIsInteracting(true);
      pendingLogZoom -= delta * (e.ctrlKey ? PINCH_ZOOM_PER_PIXEL : WHEEL_ZOOM_PER_PIXEL);
      wheelPoint = { x: e.clientX, y: e.clientY };
      clickStart = null; 
      keepInteracting();
      if (wheelFrame === null) wheelFrame = requestAnimationFrame(stepWheelZoom);
    };

    canvas.addEventListener('pointerdown', handlePointerDown);
    canvas.addEventListener('pointermove', handlePointerMove);
    canvas.addEventListener('pointerup', handlePointerUp);
    canvas.addEventListener('pointercancel', handlePointerUp);
    canvas.addEventListener('pointerout', handlePointerUp);
    canvas.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      canvas.removeEventListener('pointerdown', handlePointerDown);
      canvas.removeEventListener('pointermove', handlePointerMove);
      canvas.removeEventListener('pointerup', handlePointerUp);
      canvas.removeEventListener('pointercancel', handlePointerUp);
      canvas.removeEventListener('pointerout', handlePointerUp);
      canvas.removeEventListener('wheel', handleWheel);
      cancelAnimationFrame(wheelFrame);
    };
  }, [onPan, onZoom, onClick]);

  return isInteracting;
};

const WebGLFractal = ({ type, juliaC, pendulumC, isColored, resetTrigger, onPointSelect }) => {
  const canvasRef = useRef(null);
  const traceCanvasRef = useRef(null);
  const transformRef = useRef({ zoom: 1, x: 0, y: 0 }); 
  const glRef = useRef(null);
  const programInfoRef = useRef(null);
  const reqRef = useRef(null);
  
  // Real-time physics and audio synth references
  const traceData = useRef({ active: false, path: [], t1: 0, t2: 0, w1: 0, w2: 0, escaped: false });
  const audioCtxRef = useRef(null);
  const audioSynthRef = useRef(null);

  const onPan = useCallback((dx, dy) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const baseZoom = canvas.clientHeight / 2.5;
    const currentZoom = baseZoom * transformRef.current.zoom;
    transformRef.current.x -= dx / currentZoom;
    transformRef.current.y += dy / currentZoom; 
  }, []);

  const onZoom = useCallback((zoomFactor, cx, cy) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const baseZoom = canvas.clientHeight / 2.5;
    
    const rect = canvas.getBoundingClientRect();
    const x = cx - rect.left;
    const y = cy - rect.top;

    const fracXBefore = (x - canvas.clientWidth / 2) / (baseZoom * transformRef.current.zoom) + transformRef.current.x;
    const fracYBefore = -(y - canvas.clientHeight / 2) / (baseZoom * transformRef.current.zoom) + transformRef.current.y;

    transformRef.current.zoom *= zoomFactor;

    const fracXAfter = (x - canvas.clientWidth / 2) / (baseZoom * transformRef.current.zoom) + transformRef.current.x;
    const fracYAfter = -(y - canvas.clientHeight / 2) / (baseZoom * transformRef.current.zoom) + transformRef.current.y;

    transformRef.current.x += (fracXBefore - fracXAfter);
    transformRef.current.y += (fracYBefore - fracYAfter);
  }, []);

  const onClick = useCallback((cx, cy) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const baseZoom = canvas.clientHeight / 2.5;
    
    const rect = canvas.getBoundingClientRect();
    const x = cx - rect.left;
    const y = cy - rect.top;

    const fracX = (x - canvas.clientWidth / 2) / (baseZoom * transformRef.current.zoom) + transformRef.current.x;
    const fracY = -(y - canvas.clientHeight / 2) / (baseZoom * transformRef.current.zoom) + transformRef.current.y;

    if (type === 'pendulum') {
      // Setup Web Audio API Continuous Stereo Synth
      if (!audioCtxRef.current) {
        audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume();
      }
      
      if (audioSynthRef.current) {
         try {
            audioSynthRef.current.gain.gain.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.05);
            audioSynthRef.current.oscL.stop(audioCtxRef.current.currentTime + 0.1);
            audioSynthRef.current.oscR.stop(audioCtxRef.current.currentTime + 0.1);
         } catch(e) {}
      }
      
      const ctx = audioCtxRef.current;
      const oscL = ctx.createOscillator();
      const oscR = ctx.createOscillator();
      const merger = ctx.createChannelMerger(2);
      const gain = ctx.createGain();
      
      // Soft waveform
      oscL.type = 'triangle';
      oscR.type = 'triangle';
      
      // Left speaker receives oscL, Right receives oscR
      oscL.connect(merger, 0, 0); 
      oscR.connect(merger, 0, 1); 
      
      merger.connect(gain);
      gain.connect(ctx.destination);
      
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.08, ctx.currentTime + 0.05);
      
      oscL.start();
      oscR.start();
      
      audioSynthRef.current = { oscL, oscR, gain };

      // Initialize the physical tracer
      traceData.current = {
        active: true,
        path: [{ t1: fracX, t2: fracY }],
        t1: fracX,
        t2: fracY,
        w1: 0,
        w2: 0,
        escaped: false
      };
    } else if (onPointSelect && (type === 'mandelbrot' || type === 'tricorn')) {
      onPointSelect(fracX, fracY);
    }
  }, [onPointSelect, type]);

  const isInteracting = useCanvasGestures(canvasRef, onPan, onZoom, onClick);

  useEffect(() => {
    let x = 0, y = 0, zoom = 1;
    if (type === 'mandelbrot' || type === 'tricorn') { x = -0.5; y = 0; }
    if (type === 'burningship') { x = -0.5; y = -0.5; }
    if (type === 'pendulum') { x = 0; y = 0; zoom = 0.4; } 
    transformRef.current = { zoom, x, y };
    traceData.current.active = false;
  }, [resetTrigger, type]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true });
    glRef.current = gl;

    if (!gl) {
      console.error("WebGL not supported");
      return;
    }

    const vertexShaderSrc = `
      attribute vec2 a_position;
      void main() {
        gl_Position = vec4(a_position, 0.0, 1.0);
      }
    `;

    const fragmentShaderSrc = `
      precision highp float;
      uniform vec2 u_resolution;
      uniform vec2 u_offset_x;
      uniform vec2 u_offset_y;
      uniform vec2 u_inv_zoom;
      uniform int u_fractalType;
      uniform vec2 u_juliaC_x;
      uniform vec2 u_juliaC_y;
      uniform float u_maxIter;
      uniform float u_pendulumDt;
      uniform int u_colorMode;
      // Always 1.0. Multiplying by it in the double-float arithmetic below stops GPU compilers (Apple's especially,
      // which use "fast math") from simplifying away the rounding-error terms that the extra precision lives in.
      uniform float u_one;

      vec3 colorPalette(float t, int type) {
        if (type == 2) {
          vec3 a = vec3(0.8, 0.5, 0.4);
          vec3 b = vec3(0.2, 0.4, 0.2);
          vec3 c = vec3(2.0, 1.0, 1.0);
          vec3 d = vec3(0.0, 0.25, 0.25);
          return a + b * cos(6.28318 * (c * t + d));
        } else if (type == 3) {
          vec3 a = vec3(0.6, 0.4, 0.8);
          vec3 b = vec3(0.4, 0.4, 0.4);
          vec3 c = vec3(1.0, 1.0, 1.0);
          vec3 d = vec3(0.3, 0.2, 0.5);
          return a + b * cos(6.28318 * (c * t + d));
        }
        vec3 a = vec3(0.5, 0.5, 0.5);
        vec3 b = vec3(0.5, 0.5, 0.5);
        vec3 c = vec3(1.0, 1.0, 1.0);
        vec3 d = vec3(0.0, 0.33, 0.67);
        return a + b * cos(6.28318 * (c * t + d));
      }

      // Double-float ("df64") arithmetic: a number is hi + lo, two floats, for about twice the digits.
      vec2 split(float a) {
        float t = a * 4097.0;
        float hi = t * u_one - (t - a);
        float lo = a * u_one - hi;
        return vec2(hi, lo);
      }

      vec2 quickTwoSum(float a, float b) {
        float s = (a + b) * u_one;
        float err = b - (s - a) * u_one;
        return vec2(s, err);
      }

      vec2 twoSum(float a, float b) {
        float s = a + b;
        float v = (s * u_one - a) * u_one;
        float err = (a - (s - v) * u_one) * u_one * u_one + (b - v);
        return vec2(s, err);
      }

      vec2 add(vec2 a, vec2 b) {
        vec2 s = twoSum(a.x, b.x);
        vec2 t = twoSum(a.y, b.y);
        s.y += t.x;
        s = quickTwoSum(s.x, s.y);
        s.y += t.y;
        return quickTwoSum(s.x, s.y);
      }

      vec2 sub(vec2 a, vec2 b) {
        return add(a, vec2(-b.x, -b.y));
      }

      vec2 mul(vec2 a, vec2 b) {
        float p = a.x * b.x;
        vec2 aS = split(a.x);
        vec2 bS = split(b.x);
        float err = ((aS.x * bS.x - p) + aS.x * bS.y + aS.y * bS.x) + aS.y * bS.y;
        err += a.x * b.y + a.y * b.x;
        return quickTwoSum(p, err);
      }

      void main() {
        vec2 fragCoord = gl_FragCoord.xy - u_resolution.xy / 2.0;
        
        vec2 uv_x = add(mul(vec2(fragCoord.x, 0.0), u_inv_zoom), u_offset_x);
        vec2 uv_y = add(mul(vec2(fragCoord.y, 0.0), u_inv_zoom), u_offset_y);

        // --- DOUBLE PENDULUM MAP ---
        if (u_fractalType == 5) {
            float t1 = uv_x.x;
            float t2 = uv_y.x;
            float w1 = 0.0;
            float w2 = 0.0;
            float dt = u_pendulumDt;
            
            int flipped = 0;
            float flipTime = 0.0;
            int maxI = int(u_maxIter);
            
            for (int i = 0; i < 4000; i++) {
                if (i >= maxI) break;
                
                float delta = t1 - t2;
                float cos_delta = cos(delta);
                float sin_delta = sin(delta);
                
                float den = 3.0 - cos(2.0 * delta); // Optimization: 4.0 - 2.0*cos^2(delta)
                float a1 = (-3.0 * sin(t1) - sin(t1 - 2.0 * t2) - 2.0 * sin_delta * (w2 * w2 + w1 * w1 * cos_delta)) / den;
                float a2 = (2.0 * sin_delta * (2.0 * w1 * w1 + 2.0 * cos(t1) + w2 * w2 * cos_delta)) / den;
                
                w1 += a1 * dt;
                w2 += a2 * dt;
                t1 += w1 * dt;
                t2 += w2 * dt;
                
                // Did it flip over 180 degrees?
                if (abs(t1) > 3.14159265 || abs(t2) > 3.14159265) {
                    flipped = 1;
                    flipTime = float(i);
                    break;
                }
            }
            
            if (flipped == 0) {
                gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); 
            } else {
                float shade = flipTime / 40.0;
                vec3 a = vec3(0.5, 0.5, 0.5);
                vec3 b = vec3(0.5, 0.5, 0.5);
                vec3 c = vec3(1.0, 1.0, 1.0);
                vec3 d = vec3(0.0, 0.33, 0.67);
                vec3 col = a + b * cos(6.28318 * (c * shade + d));
                
                if (u_colorMode == 0) {
                    gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0); // Binary Mask
                } else {
                    gl_FragColor = vec4(col, 1.0); // Smooth Shading
                }
            }
            return;
        }

        vec2 z_re = u_fractalType == 1 ? uv_x : vec2(0.0);
        vec2 z_im = u_fractalType == 1 ? uv_y : vec2(0.0);

        vec2 c_re = u_fractalType == 1 ? u_juliaC_x : uv_x;
        vec2 c_im = u_fractalType == 1 ? u_juliaC_y : uv_y;

        float iter = 0.0;
        int maxI = int(u_maxIter);

        for (int i = 0; i < 3500; i++) {
          if (i >= maxI) break;

          if (u_fractalType == 2) {
            z_re = z_re.x < 0.0 ? vec2(-z_re.x, -z_re.y) : z_re;
            z_im = z_im.x < 0.0 ? vec2(-z_im.x, -z_im.y) : z_im;
          } else if (u_fractalType == 3) {
            z_im = vec2(-z_im.x, -z_im.y);
          }

          vec2 z_re2 = mul(z_re, z_re);
          vec2 z_im2 = mul(z_im, z_im);
          
          float mag2 = z_re2.x + z_im2.x;
          if (mag2 > 10.0) break;

          vec2 new_re = add(sub(z_re2, z_im2), c_re);
          vec2 new_im = mul(vec2(2.0, 0.0), mul(z_re, z_im));
          
          if (u_fractalType == 2) {
            new_im = vec2(-new_im.x, -new_im.y);
          }

          new_im = add(new_im, c_im);

          z_re = new_re;
          z_im = new_im;
          iter++;
        }

        if (iter >= float(maxI)) {
          gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        } else {
          float mag2 = z_re.x*z_re.x + z_im.x*z_im.x;
          float log_zn = log(mag2) / 2.0;
          float nu = log(log_zn / log(2.0)) / log(2.0);
          float smoothIter = iter + 1.0 - nu;
          vec3 col = colorPalette(smoothIter / 50.0, u_fractalType);
          
          if (u_colorMode == 0) {
              gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
          } else {
              gl_FragColor = vec4(col, 1.0);
          }
        }
      }
    `;

    const compileShader = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error(gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    };

    const vs = compileShader(gl.VERTEX_SHADER, vertexShaderSrc);
    const fs = compileShader(gl.FRAGMENT_SHADER, fragmentShaderSrc);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    const positionBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1,  1, -1,  -1, 1,
      -1,  1,  1, -1,   1, 1
    ]), gl.STATIC_DRAW);

    programInfoRef.current = {
      program,
      positionLocation: gl.getAttribLocation(program, 'a_position'),
      resolutionLocation: gl.getUniformLocation(program, 'u_resolution'),
      offsetXLocation: gl.getUniformLocation(program, 'u_offset_x'),
      offsetYLocation: gl.getUniformLocation(program, 'u_offset_y'),
      invZoomLocation: gl.getUniformLocation(program, 'u_inv_zoom'),
      oneLocation: gl.getUniformLocation(program, 'u_one'),
      fractalTypeLocation: gl.getUniformLocation(program, 'u_fractalType'),
      juliaCXLocation: gl.getUniformLocation(program, 'u_juliaC_x'),
      juliaCYLocation: gl.getUniformLocation(program, 'u_juliaC_y'),
      maxIterLocation: gl.getUniformLocation(program, 'u_maxIter'),
      pendulumDtLocation: gl.getUniformLocation(program, 'u_pendulumDt'),
      colorModeLocation: gl.getUniformLocation(program, 'u_colorMode'),
      buffer: positionBuffer
    };

    return () => {
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      gl.deleteBuffer(positionBuffer);
    };
  }, [type]);

  const splitDouble = (val) => {
    const hi = Math.fround(val);
    const lo = val - hi;
    return [hi, lo];
  };

  useEffect(() => {
    const render = () => {
      const canvas = canvasRef.current;
      const gl = glRef.current;
      if (!canvas || !gl || !programInfoRef.current) return;

      const dpr = window.devicePixelRatio || 1;
      const downsample = isInteracting ? 2 : 1;
      const effectiveDpr = dpr / downsample;

      const displayWidth = Math.floor(canvas.clientWidth * effectiveDpr);
      const displayHeight = Math.floor(canvas.clientHeight * effectiveDpr);
      
      if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
        canvas.width = displayWidth;
        canvas.height = displayHeight;
      }
      
      gl.viewport(0, 0, gl.canvas.width, gl.canvas.height);

      gl.useProgram(programInfoRef.current.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, programInfoRef.current.buffer);
      gl.enableVertexAttribArray(programInfoRef.current.positionLocation);
      gl.vertexAttribPointer(programInfoRef.current.positionLocation, 2, gl.FLOAT, false, 0, 0);

      const p = programInfoRef.current;
      gl.uniform2f(p.resolutionLocation, canvas.width, canvas.height);
      
      const baseZoom = canvas.clientHeight / 2.5;
      const cssPerPixel = canvas.clientHeight / canvas.height;   // a canvas pixel's size in CSS pixels (changes with resolution)
      const invZoom = cssPerPixel / (baseZoom * transformRef.current.zoom);
      
      let dynamicIter = Math.min(3500, 150 + Math.max(0, Math.log10(transformRef.current.zoom)) * 300);
      if (type === 'pendulum' && pendulumC?.maxIter !== undefined) {
          dynamicIter = pendulumC.maxIter;
      }
      
      const typeInt = type === 'mandelbrot' ? 0 : type === 'julia' ? 1 : type === 'burningship' ? 2 : type === 'tricorn' ? 3 : type === 'pendulum' ? 5 : 0;

      gl.uniform1f(p.maxIterLocation, dynamicIter);
      gl.uniform1f(p.pendulumDtLocation, pendulumC?.dt || 0.05);
      gl.uniform2f(p.invZoomLocation, ...splitDouble(invZoom));
      gl.uniform1f(p.oneLocation, 1.0);
      gl.uniform2f(p.offsetXLocation, ...splitDouble(transformRef.current.x));
      gl.uniform2f(p.offsetYLocation, ...splitDouble(transformRef.current.y));
      
      gl.uniform1i(p.fractalTypeLocation, typeInt);
      gl.uniform2f(p.juliaCXLocation, ...splitDouble(juliaC.x));
      gl.uniform2f(p.juliaCYLocation, ...splitDouble(juliaC.y));
      
      gl.uniform1i(p.colorModeLocation, isColored ? 1 : 0);

      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // --- JAVASCRIPT PHYSICS TRACER OVERLAY ---
      if (traceCanvasRef.current) {
          const tCanvas = traceCanvasRef.current;
          const displayW = tCanvas.clientWidth * dpr;
          const displayH = tCanvas.clientHeight * dpr;
          
          if (tCanvas.width !== displayW || tCanvas.height !== displayH) {
              tCanvas.width = displayW;
              tCanvas.height = displayH;
          }

          const tCtx = tCanvas.getContext('2d');
          tCtx.clearRect(0, 0, tCanvas.width, tCanvas.height);

          if (type === 'pendulum' && traceData.current.active) {
              let td = traceData.current;
              let { dt } = pendulumC;
              
              if (!td.escaped && td.path.length < 5000) {
                  // Run 15 steps per graphical frame to trace smoothly
                  for(let k = 0; k < 15; k++) { 
                      let delta = td.t1 - td.t2;
                      let cos_d = Math.cos(delta);
                      let sin_d = Math.sin(delta);
                      let den = 3.0 - Math.cos(2.0 * delta);
                      
                      let a1 = (-3.0 * Math.sin(td.t1) - Math.sin(td.t1 - 2.0 * td.t2) - 2.0 * sin_d * (td.w2 * td.w2 + td.w1 * td.w1 * cos_d)) / den;
                      let a2 = (2.0 * sin_d * (2.0 * td.w1 * td.w1 + 2.0 * Math.cos(td.t1) + td.w2 * td.w2 * cos_d)) / den;
                      
                      td.w1 += a1 * dt;
                      td.w2 += a2 * dt;
                      td.t1 += td.w1 * dt;
                      td.t2 += td.w2 * dt;
                      
                      td.path.push({ t1: td.t1, t2: td.t2 });

                      // ESCAPE CONDITION
                      if (Math.abs(td.t1) > Math.PI || Math.abs(td.t2) > Math.PI) {
                          td.escaped = true;
                          if (audioSynthRef.current && audioCtxRef.current) {
                              audioSynthRef.current.gain.gain.setTargetAtTime(0, audioCtxRef.current.currentTime, 0.05);
                              let savedSynth = audioSynthRef.current;
                              setTimeout(() => {
                                  try {
                                      savedSynth.oscL.stop();
                                      savedSynth.oscR.stop();
                                  } catch(e) {}
                              }, 100);
                              audioSynthRef.current = null;
                          }
                          break;
                      }
                  }
                  
                  // Update Continuous Stereo Audio Pitch (Left = X, Right = Y)
                  if (!td.escaped && audioSynthRef.current && audioCtxRef.current) {
                      const { oscL, oscR } = audioSynthRef.current;
                      const now = audioCtxRef.current.currentTime;
                      let tip_x = Math.sin(td.t1) + Math.sin(td.t2);
                      let tip_y = -(Math.cos(td.t1) + Math.cos(td.t2)); 
                      
                      // Base frequency 300Hz, musically scaled by position
                      let freqL = 300 * Math.pow(2, tip_x / 1.5);
                      let freqR = 300 * Math.pow(2, tip_y / 1.5);
                      
                      // Smoothly glide frequencies
                      oscL.frequency.setTargetAtTime(freqL, now, 0.016);
                      oscR.frequency.setTargetAtTime(freqR, now, 0.016);
                  }
              }

              // Mapping exactly aligned with WebGL physical pixels
              const overlayBaseZoom = (tCanvas.height / dpr) / 2.5; 
              const tr = transformRef.current;
              const cx = tCanvas.width / 2;
              const cy = tCanvas.height / 2;
              
              // 1. Draw Phase Space Trace (The Yellow Line)
              tCtx.beginPath();
              tCtx.strokeStyle = '#facc15'; 
              tCtx.lineWidth = 3 * dpr;
              tCtx.lineJoin = 'round';
              tCtx.lineCap = 'round';
              
              for (let i = 0; i < td.path.length; i++) {
                  let p = td.path[i];
                  let sx = cx + (p.t1 - tr.x) * overlayBaseZoom * tr.zoom * dpr;
                  let sy = cy - (p.t2 - tr.y) * overlayBaseZoom * tr.zoom * dpr;
                  if (i === 0) tCtx.moveTo(sx, sy);
                  else tCtx.lineTo(sx, sy);
              }
              tCtx.stroke();

              // Draw Leading Dot
              if (td.path.length > 0) {
                  const last = td.path[td.path.length - 1];
                  let sx = cx + (last.t1 - tr.x) * overlayBaseZoom * tr.zoom * dpr;
                  let sy = cy - (last.t2 - tr.y) * overlayBaseZoom * tr.zoom * dpr;
                  
                  tCtx.fillStyle = '#facc15';
                  tCtx.beginPath(); tCtx.arc(sx, sy, 5 * dpr, 0, 2 * Math.PI); tCtx.fill();
                  tCtx.strokeStyle = '#000000';
                  tCtx.lineWidth = 2 * dpr;
                  tCtx.stroke();
                  
                  // 2. PICTURE IN PICTURE: Physical Pendulum drawing!
                  const ax = 80 * dpr;
                  const ay = 80 * dpr;
                  const L = 35 * dpr; // Arm length
                  
                  let ex = ax + L * Math.sin(last.t1);
                  let ey = ay + L * Math.cos(last.t1);
                  let tx = ex + L * Math.sin(last.t2);
                  let ty = ey + L * Math.cos(last.t2);

                  // Panel Background
                  tCtx.fillStyle = 'rgba(15, 23, 42, 0.7)';
                  tCtx.beginPath();
                  tCtx.roundRect(ax - L*2 - 20*dpr, ay - L*2 - 20*dpr, L*4 + 40*dpr, L*4 + 60*dpr, 16*dpr);
                  tCtx.fill();
                  tCtx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
                  tCtx.lineWidth = 1 * dpr;
                  tCtx.stroke();
                  
                  // Label
                  tCtx.fillStyle = 'rgba(255,255,255,0.5)';
                  tCtx.font = `${10*dpr}px sans-serif`;
                  tCtx.textAlign = 'center';
                  tCtx.fillText("PHYSICAL", ax, ay - L*2 - 6*dpr);

                  // --- DRAW TIP TRACE (Pink Glowing Path) ---
                  tCtx.beginPath();
                  tCtx.strokeStyle = 'rgba(236, 72, 153, 0.7)'; // Pink trace
                  tCtx.lineWidth = 2 * dpr;
                  tCtx.lineJoin = 'round';
                  tCtx.lineCap = 'round';
                  const startIdx = Math.max(0, td.path.length - 400); 
                  for(let i = startIdx; i < td.path.length; i++) {
                      let pt = td.path[i];
                      let pt_tx = ax + L * Math.sin(pt.t1) + L * Math.sin(pt.t2);
                      let pt_ty = ay + L * Math.cos(pt.t1) + L * Math.cos(pt.t2);
                      if (i === startIdx) tCtx.moveTo(pt_tx, pt_ty);
                      else tCtx.lineTo(pt_tx, pt_ty);
                  }
                  tCtx.stroke();

                  // Pendulum Arms
                  tCtx.beginPath();
                  tCtx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
                  tCtx.lineWidth = 4 * dpr;
                  tCtx.lineCap = 'round';
                  tCtx.lineJoin = 'round';
                  tCtx.moveTo(ax, ay);
                  tCtx.lineTo(ex, ey);
                  tCtx.lineTo(tx, ty);
                  tCtx.stroke();

                  // Joints
                  tCtx.fillStyle = '#facc15'; 
                  tCtx.beginPath(); tCtx.arc(ax, ay, 5 * dpr, 0, Math.PI * 2); tCtx.fill();
                  tCtx.beginPath(); tCtx.arc(ex, ey, 5 * dpr, 0, Math.PI * 2); tCtx.fill();
                  
                  tCtx.fillStyle = td.escaped ? '#ef4444' : '#facc15'; 
                  tCtx.beginPath(); tCtx.arc(tx, ty, 6 * dpr, 0, Math.PI * 2); tCtx.fill();
              }
          }
      }

      reqRef.current = requestAnimationFrame(render);
    };

    reqRef.current = requestAnimationFrame(render);
    return () => {
        cancelAnimationFrame(reqRef.current);
        if (audioSynthRef.current) {
            try {
                audioSynthRef.current.gain.gain.setValueAtTime(0, audioCtxRef.current.currentTime);
                audioSynthRef.current.oscL.stop();
                audioSynthRef.current.oscR.stop();
            } catch(e) {}
        }
    };
  }, [type, juliaC, pendulumC, isColored, isInteracting]);

  return (
    <div className="w-full h-full relative">
      <canvas 
        ref={canvasRef} 
        className={`w-full h-full absolute inset-0 touch-none bg-black ${(type === 'mandelbrot' || type === 'tricorn') ? 'cursor-crosshair' : ''}`}
      />
      <canvas 
        ref={traceCanvasRef} 
        className="w-full h-full absolute inset-0 pointer-events-none"
      />
    </div>
  );
};

const buildLSystem = (type, iterations, config) => {
  let maxPoints = 10000;
  if (type === 'dragon') maxPoints = Math.pow(2, iterations) + 10;
  if (type === 'koch') maxPoints = Math.pow(4, iterations) + 10;
  if (type === 'squareKoch') maxPoints = Math.pow(8, iterations) + 10;
  if (type === 'hilbert') maxPoints = Math.pow(4, iterations) + 10;
  if (type === 'levy') maxPoints = Math.pow(2, iterations) + 10;
  if (type === 'arrowhead') maxPoints = Math.pow(3, iterations) + 10;
  if (type === 'gosper') maxPoints = Math.pow(7, iterations) + 10;
  if (type === 'terdragon') maxPoints = Math.pow(3, iterations) + 10;

  const vX = new Float32Array(maxPoints);
  const vY = new Float32Array(maxPoints);
  let ptr = 0;
  
  let cx = 0, cy = 0, ca = 0;
  let minX = 0, maxX = 0, minY = 0, maxY = 0;
  const aRad = (config.angle || 90) * Math.PI / 180;

  if (type === 'arrowhead' && iterations % 2 === 0) ca = 60 * Math.PI / 180;

  const pushP = () => {
    vX[ptr] = cx; vY[ptr] = cy; ptr++;
    if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
  };
  
  pushP(); 

  const forward = () => {
    cx += Math.cos(ca); cy += Math.sin(ca);
    pushP();
  };
  const turn = (mult) => { ca += aRad * mult; };

  const DragonX = (n) => { if(n===0) return; DragonX(n-1); turn(1); DragonY(n-1); forward(); turn(1); };
  const DragonY = (n) => { if(n===0) return; turn(-1); forward(); DragonX(n-1); turn(-1); DragonY(n-1); };
  
  const KochF = (n) => { if(n===0) { forward(); return; } KochF(n-1); turn(-1); KochF(n-1); turn(2); KochF(n-1); turn(-1); KochF(n-1); };
  const SqrKochF = (n) => { if(n===0) { forward(); return; } SqrKochF(n-1); turn(-1); SqrKochF(n-1); turn(1); SqrKochF(n-1); turn(1); SqrKochF(n-1); turn(-1); SqrKochF(n-1); };
  
  const HilbA = (n) => { if(n===0) return; turn(-1); HilbB(n-1); forward(); turn(1); HilbA(n-1); forward(); HilbA(n-1); turn(1); forward(); HilbB(n-1); turn(-1); };
  const HilbB = (n) => { if(n===0) return; turn(1); HilbA(n-1); forward(); turn(-1); HilbB(n-1); forward(); HilbB(n-1); turn(-1); forward(); HilbA(n-1); turn(1); };

  const LevyF = (n) => { if(n===0) { forward(); return; } turn(1); LevyF(n-1); turn(-2); LevyF(n-1); turn(1); };
  
  const ArrowA = (n) => { if(n===0) { forward(); return; } ArrowB(n-1); turn(-1); ArrowA(n-1); turn(-1); ArrowB(n-1); };
  const ArrowB = (n) => { if(n===0) { forward(); return; } ArrowA(n-1); turn(1); ArrowB(n-1); turn(1); ArrowA(n-1); };

  const GospA = (n) => { if(n===0) { forward(); return; } GospA(n-1); turn(-1); GospB(n-1); turn(-2); GospB(n-1); turn(1); GospA(n-1); turn(2); GospA(n-1); GospA(n-1); turn(1); GospB(n-1); turn(-1); };
  const GospB = (n) => { if(n===0) { forward(); return; } turn(1); GospA(n-1); turn(-1); GospB(n-1); GospB(n-1); turn(-2); GospB(n-1); turn(-1); GospA(n-1); turn(2); GospA(n-1); turn(1); GospB(n-1); };

  const TerF = (n) => { if(n===0) { forward(); return; } TerF(n-1); turn(1); TerF(n-1); turn(-1); TerF(n-1); };

  if (type === 'dragon') { forward(); DragonX(iterations); }
  else if (type === 'koch') KochF(iterations);
  else if (type === 'squareKoch') SqrKochF(iterations);
  else if (type === 'hilbert') HilbA(iterations);
  else if (type === 'levy') LevyF(iterations);
  else if (type === 'arrowhead') ArrowA(iterations);
  else if (type === 'gosper') GospA(iterations);
  else if (type === 'terdragon') TerF(iterations);

  return { vX, vY, count: ptr, minX, maxX, minY, maxY };
};

const buildCascadeSequence = (iterations) => {
  const len = 1 << iterations; 
  const seq = new Int32Array(len);
  seq[0] = 1;
  let size = 1;
  for (let i = 0; i < iterations; i++) {
      for (let j = 0; j < size; j++) {
          seq[size + j] = seq[j]; 
          seq[j] *= 2;            
      }
      size *= 2;
  }
  return { seq, size };
};

const CanvasFractal2D = ({ 
  type, treeConfig, sequenceConfig, cascadeConfig, harmonicCascadeConfig, angleCascadeConfig, towerConfig, 
  dragonConfig, kochConfig, squareKochConfig, hilbertConfig, levyConfig, arrowheadConfig, gosperConfig, terdragonConfig,
  sierpinskiConfig, carpetConfig, vicsekConfig, fernConfig, chaosSierpinskiConfig, phyllotaxisConfig, resetTrigger 
}) => {
  const canvasRef = useRef(null);
  const transformRef = useRef({ zoom: 1, x: 0, y: 0 }); 
  const reqRef = useRef(null);

  const MAX_IFS_POINTS = 3000000;
  const ifsPointsRef = useRef(new Float32Array(MAX_IFS_POINTS * 2));
  const ifsColorsRef = useRef(new Uint8Array(MAX_IFS_POINTS));
  const ifsCountRef = useRef(0);
  
  const renderStateRef = useRef({
    type: null,
    zoom: 1,
    x: 0,
    y: 0,
    configStr: "",
    ifsX: 0,
    ifsY: 0
  });

  const onPan = useCallback((dx, dy) => {
    transformRef.current.x += dx / transformRef.current.zoom;
    transformRef.current.y += dy / transformRef.current.zoom;
  }, []);

  const onZoom = useCallback((zoomFactor, cx, cy) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const x = cx - rect.left - canvas.clientWidth / 2;
    const y = cy - rect.top - canvas.clientHeight / 2;

    const nx = x / transformRef.current.zoom - transformRef.current.x;
    const ny = y / transformRef.current.zoom - transformRef.current.y;

    transformRef.current.zoom *= zoomFactor;

    transformRef.current.x = x / transformRef.current.zoom - nx;
    transformRef.current.y = y / transformRef.current.zoom - ny;
  }, []);

  const isInteracting = useCanvasGestures(canvasRef, onPan, onZoom);

  useEffect(() => {
    transformRef.current = { zoom: 1, x: 0, y: 0 };
    ifsCountRef.current = 0; 
    renderStateRef.current.type = null;
  }, [resetTrigger, type]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d', { alpha: false });
    let isDrawing = false;

    let lsData = null;
    let seqData = null;
    
    if (['dragon', 'koch', 'squareKoch', 'hilbert', 'levy', 'arrowhead', 'gosper', 'terdragon'].includes(type)) {
      let cfg = {};
      if (type === 'dragon') cfg = dragonConfig;
      if (type === 'koch') cfg = { angle: 60, ...kochConfig };
      if (type === 'squareKoch') cfg = { angle: 90, ...squareKochConfig };
      if (type === 'hilbert') cfg = { angle: 90, ...hilbertConfig };
      if (type === 'levy') cfg = { angle: 45, ...levyConfig };
      if (type === 'arrowhead') cfg = { angle: 60, ...arrowheadConfig };
      if (type === 'gosper') cfg = { angle: 60, ...gosperConfig };
      if (type === 'terdragon') cfg = { angle: 120, ...terdragonConfig };
      lsData = buildLSystem(type, cfg.iterations, cfg);
    }

    if (['cascade', 'tower', 'harmonicCascade'].includes(type)) {
      const iter = type === 'tower' ? towerConfig.iterations : (type === 'harmonicCascade' ? harmonicCascadeConfig.iterations : cascadeConfig.iterations);
      seqData = buildCascadeSequence(iter);
    }
    
    let angleCascadeSeq = [];
    if (type === 'angleCascade') {
        const { iterations, startAngle, multiplier } = angleCascadeConfig;
        angleCascadeSeq = [startAngle];
        for(let i=0; i<iterations; i++) {
          let next = [];
          for(let j=0; j<angleCascadeSeq.length; j++) {
            next.push(angleCascadeSeq[j]);
            next.push(angleCascadeSeq[j] * multiplier);
          }
          angleCascadeSeq = next;
        }
    }

    const isIFS = type === 'fern' || type === 'chaosSierpinski';
    let activeConfigStr = "";
    if (type === 'fern') activeConfigStr = JSON.stringify(fernConfig);
    if (type === 'chaosSierpinski') activeConfigStr = JSON.stringify(chaosSierpinskiConfig);

    if (isIFS && renderStateRef.current.configStr !== activeConfigStr) {
        ifsCountRef.current = 0;
        renderStateRef.current.ifsX = 0;
        renderStateRef.current.ifsY = 0;
        renderStateRef.current.configStr = activeConfigStr;
    }

    const renderSierpinskiTriangle = () => {
      const { iterations } = sierpinskiConfig;
      const size = Math.min(canvas.width, canvas.height) * 0.8;
      const h = size * Math.sqrt(3) / 2;

      ctx.save();
      ctx.translate(0, h / 3); 

      const gradient = ctx.createLinearGradient(-size/2, 0, size/2, -h);
      gradient.addColorStop(0, '#06b6d4'); 
      gradient.addColorStop(0.5, '#ec4899'); 
      gradient.addColorStop(1, '#eab308'); 
      ctx.fillStyle = gradient; 

      const drawTri = (x, y, s, depth) => {
        if (depth === 0) {
          ctx.beginPath();
          ctx.moveTo(x, y - s * Math.sqrt(3) / 2);
          ctx.lineTo(x + s / 2, y);
          ctx.lineTo(x - s / 2, y);
          ctx.closePath();
          ctx.fill();
          return;
        }
        const ns = s / 2;
        const nh = ns * Math.sqrt(3) / 2;
        drawTri(x, y - nh, ns, depth - 1); 
        drawTri(x - ns / 2, y, ns, depth - 1); 
        drawTri(x + ns / 2, y, ns, depth - 1); 
      };

      drawTri(0, 0, size, iterations);
      ctx.restore();
    };

    const renderSierpinskiCarpet = () => {
      const { iterations } = carpetConfig;
      const size = Math.min(canvas.width, canvas.height) * 0.8;

      ctx.save();
      const gradient = ctx.createLinearGradient(-size/2, size/2, size/2, -size/2);
      gradient.addColorStop(0, '#8b5cf6'); 
      gradient.addColorStop(0.5, '#ec4899'); 
      gradient.addColorStop(1, '#f59e0b'); 
      ctx.fillStyle = gradient;

      const drawSquare = (x, y, s, depth) => {
        if (depth === 0) {
          ctx.fillRect(x, y, s, s);
          return;
        }
        const ns = s / 3;
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) {
            if (i === 1 && j === 1) continue; 
            drawSquare(x + i * ns, y + j * ns, ns, depth - 1);
          }
        }
      };

      drawSquare(-size / 2, -size / 2, size, iterations);
      ctx.restore();
    };

    const renderVicsekFractal = () => {
      const { iterations } = vicsekConfig;
      const size = Math.min(canvas.width, canvas.height) * 0.8;

      ctx.save();

      const gradient = ctx.createLinearGradient(-size/2, size/2, size/2, -size/2);
      gradient.addColorStop(0, '#38bdf8'); 
      gradient.addColorStop(0.5, '#818cf8'); 
      gradient.addColorStop(1, '#34d399'); 
      ctx.fillStyle = gradient;

      const drawVicsek = (x, y, s, depth) => {
        if (depth === 0) {
          ctx.fillRect(x, y, s, s);
          return;
        }
        const ns = s / 3;
        drawVicsek(x + ns, y + ns, ns, depth - 1); 
        drawVicsek(x + ns, y, ns, depth - 1); 
        drawVicsek(x + ns, y + 2*ns, ns, depth - 1); 
        drawVicsek(x, y + ns, ns, depth - 1); 
        drawVicsek(x + 2*ns, y + ns, ns, depth - 1); 
      };

      drawVicsek(-size / 2, -size / 2, size, iterations);
      ctx.restore();
    };

    const generateIFSData = () => {
        if (type === 'fern') {
            const { points } = fernConfig;
            let x = renderStateRef.current.ifsX;
            let y = renderStateRef.current.ifsY;
            
            for (let i = 0; i < points; i++) {
                let nextX, nextY;
                let r = Math.random();
                if (r < 0.01) { nextX = 0; nextY = 0.16 * y; } 
                else if (r < 0.86) { nextX = 0.85 * x + 0.04 * y; nextY = -0.04 * x + 0.85 * y + 1.6; } 
                else if (r < 0.93) { nextX = 0.2 * x - 0.26 * y; nextY = 0.23 * x + 0.22 * y + 1.6; } 
                else { nextX = -0.15 * x + 0.28 * y; nextY = 0.26 * x + 0.24 * y + 0.44; }
                x = nextX; y = nextY;
                
                let idx = ifsCountRef.current % MAX_IFS_POINTS;
                ifsPointsRef.current[idx * 2] = x;
                ifsPointsRef.current[idx * 2 + 1] = y;
                ifsColorsRef.current[idx] = 0; 
                ifsCountRef.current++;
            }
            renderStateRef.current.ifsX = x;
            renderStateRef.current.ifsY = y;
        } 
        else if (type === 'chaosSierpinski') {
            const { points, vertices, jumpRatio } = chaosSierpinskiConfig;
            let x = renderStateRef.current.ifsX;
            let y = renderStateRef.current.ifsY;
            
            const v = [];
            for (let i = 0; i < vertices; i++) {
                let angle = -Math.PI / 2 + (Math.PI * 2 * i / vertices);
                v.push({ x: Math.cos(angle), y: Math.sin(angle) });
            }
            
            for (let i = 0; i < points; i++) {
                const targetIdx = Math.floor(Math.random() * vertices);
                const target = v[targetIdx];
                x = x + (target.x - x) * jumpRatio;
                y = y + (target.y - y) * jumpRatio;
                
                let idx = ifsCountRef.current % MAX_IFS_POINTS;
                ifsPointsRef.current[idx * 2] = x;
                ifsPointsRef.current[idx * 2 + 1] = y;
                ifsColorsRef.current[idx] = targetIdx;
                ifsCountRef.current++;
            }
            renderStateRef.current.ifsX = x;
            renderStateRef.current.ifsY = y;
        }
    };

    const drawIFSBuffer = (tr) => {
        const k = canvas.width / Math.max(1, canvas.clientWidth);   // canvas pixels per CSS pixel (the pan offset is in CSS pixels)
        const cx = canvas.width / 2;
        const cy = canvas.height / 2;
        const totalToDraw = Math.min(ifsCountRef.current, MAX_IFS_POINTS);
        const dSize = 1.5; 

        if (type === 'fern') {
            const scale = Math.min(canvas.width, canvas.height) / 11; 
            
            ctx.fillStyle = '#10b981';
            ctx.beginPath();
            for(let i = 0; i < totalToDraw; i++) {
                let px = ifsPointsRef.current[i * 2];
                let py = ifsPointsRef.current[i * 2 + 1];
                
                let fx = px * scale;
                let fy = -py * scale + (4 * scale); 
                
                let sx = cx + (fx + tr.x * k) * tr.zoom;
                let sy = cy + (fy + tr.y * k) * tr.zoom;
                
                ctx.rect(sx, sy, dSize, dSize);
            }
            ctx.fill();
        } 
        else if (type === 'chaosSierpinski') {
            const { vertices } = chaosSierpinskiConfig;
            const scale = Math.min(canvas.width, canvas.height) * 0.45;
            const colors = ['#06b6d4', '#ec4899', '#eab308', '#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444'];
            
            for(let cIdx = 0; cIdx < vertices; cIdx++) {
                ctx.fillStyle = colors[cIdx % colors.length];
                ctx.beginPath();
                for(let i = 0; i < totalToDraw; i++) {
                    if (ifsColorsRef.current[i] === cIdx) {
                        let px = ifsPointsRef.current[i * 2];
                        let py = ifsPointsRef.current[i * 2 + 1];
                        
                        let fx = px * scale;
                        let fy = py * scale + (scale * 0.15); 
                        
                        let sx = cx + (fx + tr.x * k) * tr.zoom;
                        let sy = cy + (fy + tr.y * k) * tr.zoom;
                        ctx.rect(sx, sy, dSize, dSize);
                    }
                }
                ctx.fill();
            }
        }
    };

    const renderPhyllotaxis = () => {
      const { seeds, angle, spread } = phyllotaxisConfig;
      ctx.save();
      
      for(let i = 0; i < seeds; i++) {
         let a = i * (angle * Math.PI / 180);
         let r = spread * Math.sqrt(i);
         let x = r * Math.cos(a);
         let y = r * Math.sin(a);
         
         let hue = (i / seeds) * 360 + 45; 
         ctx.fillStyle = `hsl(${hue}, 90%, 60%)`;
         ctx.beginPath();
         ctx.arc(x, y, 2 + (i/seeds) * 3, 0, 2 * Math.PI);
         ctx.fill();
      }
      ctx.restore();
    };

    const renderFastTree = (x, y, a, len, depth, angleStep, branches, path) => {
        let nx = x + Math.cos(a)*len;
        let ny = y + Math.sin(a)*len;
        path.moveTo(x, y);
        path.lineTo(nx, ny);
        if(depth > 0) {
            const startA = branches > 1 ? a - angleStep/2 : a;
            const stepA = branches > 1 ? angleStep / (branches - 1) : 0;
            for(let i=0; i<branches; i++) {
                renderFastTree(nx, ny, startA + i*stepA, len*0.72, depth-1, angleStep, branches, path);
            }
        }
    };

    const renderTree = () => {
      const { branches, angle, depth } = treeConfig;
      ctx.strokeStyle = '#10b981'; 
      ctx.lineCap = 'round';
      ctx.lineWidth = 2 / transformRef.current.zoom;
      
      const path = new Path2D();
      renderFastTree(0, canvas.height/5, -Math.PI/2, Math.min(canvas.width, canvas.height)*0.15, depth, angle*Math.PI/180, branches, path);
      ctx.stroke(path);
    };

    const renderFastSequenceTree = (x, y, a, len, depth, angleStep, path) => {
        let nx = x + Math.cos(a)*len;
        let ny = y + Math.sin(a)*len;
        path.moveTo(x, y);
        path.lineTo(nx, ny);
        if(depth > 0) {
            renderFastSequenceTree(nx, ny, a - angleStep, len*0.75, depth-1, angleStep, path);
            renderFastSequenceTree(nx, ny, a + angleStep, len*0.375, depth-1, angleStep, path);
        }
    }

    const renderSequenceTree = () => {
      const { angle, depth } = sequenceConfig;
      ctx.strokeStyle = '#f59e0b'; 
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.5 / transformRef.current.zoom;

      const path = new Path2D();
      renderFastSequenceTree(0, canvas.height/3, -Math.PI/2, Math.min(canvas.width, canvas.height)*0.22, depth, angle*Math.PI/180, path);
      ctx.stroke(path);
    };

    const renderSequenceTower = () => {
      let totalH = 0;
      let maxW = seqData.seq[0] || 1; 

      for (let i = 0; i < seqData.size; i++) {
        totalH += towerConfig.proportional === 1 ? seqData.seq[i] : 1;
      }

      const scaleW = maxW * 1.2;
      const scaleH = totalH * 1.1;
      const fitScale = Math.min(canvas.width, canvas.height) * 0.85 / Math.max(scaleW, scaleH);

      ctx.save();
      ctx.scale(fitScale, fitScale);
      ctx.translate(0, totalH / 2);

      let currY = 0;
      for (let i = 0; i < seqData.size; i++) {
        let w = seqData.seq[i];
        let h = towerConfig.proportional === 1 ? w : 1;
        let x = -w / 2;
        let y = -currY - h;

        const hue = (Math.log2(w) / Math.log2(maxW)) * 260 + 100;
        ctx.fillStyle = `hsl(${hue}, 80%, 60%)`;
        
        ctx.lineWidth = 1 / (transformRef.current.zoom * fitScale);
        ctx.strokeStyle = '#0f172a'; 

        ctx.fillRect(x, y, w, h);
        ctx.strokeRect(x, y, w, h);

        currY += h; 
      }

      ctx.restore();
    };

    const renderCascadeCurve = () => {
      let currX = 0, currY = 0, currA = 0;
      let minX = 0, maxX = 0, minY = 0, maxY = 0;
      const aRad = (cascadeConfig.angle * Math.PI) / 180;

      for(let i = 0; i < seqData.size; i++) {
        let len = seqData.seq[i];
        currX += Math.cos(currA) * len;
        currY += Math.sin(currA) * len;
        
        if (currX < minX) minX = currX;
        if (currX > maxX) maxX = currX;
        if (currY < minY) minY = currY;
        if (currY > maxY) maxY = currY;

        currA += aRad * (cascadeConfig.alternate === 1 && i % 2 !== 0 ? -1 : 1);
      }

      let scaleW = maxX - minX || 1;
      let scaleH = maxY - minY || 1;
      const fitScale = Math.min(canvas.width, canvas.height) * 0.7 / Math.max(scaleW, scaleH);

      ctx.lineWidth = 1.5 / (transformRef.current.zoom * fitScale);
      ctx.lineJoin = 'bevel';

      ctx.save();
      ctx.scale(fitScale, fitScale);
      ctx.translate(-(minX + scaleW / 2), -(minY + scaleH / 2));

      const path = new Path2D();
      currX = 0; currY = 0; currA = 0;
      path.moveTo(currX, currY);

      for(let i = 0; i < seqData.size; i++) {
        let len = seqData.seq[i];
        currX += Math.cos(currA) * len;
        currY += Math.sin(currA) * len;
        path.lineTo(currX, currY);
        currA += aRad * (cascadeConfig.alternate === 1 && i % 2 !== 0 ? -1 : 1);
      }

      ctx.strokeStyle = '#f43f5e'; 
      ctx.stroke(path);
      ctx.restore();
    };

    const renderHarmonicCascade = () => {
      let currX = 0, currY = 0, currA = 0;
      let minX = 0, maxX = 0, minY = 0, maxY = 0;

      for (let i = 0; i < seqData.size; i++) {
        let val = seqData.seq[i];
        let angleDeg = harmonicCascadeConfig.baseAngle / val;
        currA += (angleDeg * Math.PI) / 180;
        currX += Math.cos(currA);
        currY += Math.sin(currA);

        if (currX < minX) minX = currX;
        if (currX > maxX) maxX = currX;
        if (currY < minY) minY = currY;
        if (currY > maxY) maxY = currY;
      }

      let scaleW = maxX - minX || 1;
      let scaleH = maxY - minY || 1;
      let cX = minX + scaleW / 2;
      let cY = minY + scaleH / 2;

      const fitScale = Math.min(canvas.width, canvas.height) * 0.7 / Math.max(scaleW, scaleH);

      ctx.lineWidth = 1.5 / (transformRef.current.zoom * fitScale);
      ctx.lineJoin = 'bevel';

      ctx.save();
      ctx.scale(fitScale, fitScale);
      ctx.translate(-cX, -cY);

      const path = new Path2D();
      currX = 0; currY = 0; currA = 0;
      path.moveTo(currX, currY);

      for (let i = 0; i < seqData.size; i++) {
        let val = seqData.seq[i];
        let angleDeg = harmonicCascadeConfig.baseAngle / val;
        currA += (angleDeg * Math.PI) / 180;
        currX += Math.cos(currA);
        currY += Math.sin(currA);
        path.lineTo(currX, currY);
      }

      ctx.strokeStyle = '#eab308'; 
      ctx.stroke(path);
      ctx.restore();
    };

    const renderAngleCascade = () => {
      let currX = 0, currY = 0, currA = 0;
      let minX = 0, maxX = 0, minY = 0, maxY = 0;

      for (let i = 0; i < angleCascadeSeq.length; i++) {
        currA += (angleCascadeSeq[i] * Math.PI) / 180;
        currX += Math.cos(currA);
        currY += Math.sin(currA);

        if (currX < minX) minX = currX;
        if (currX > maxX) maxX = currX;
        if (currY < minY) minY = currY;
        if (currY > maxY) maxY = currY;
      }

      let scaleW = maxX - minX || 1;
      let scaleH = maxY - minY || 1;
      let cX = minX + scaleW / 2;
      let cY = minY + scaleH / 2;

      const fitScale = Math.min(canvas.width, canvas.height) * 0.7 / Math.max(scaleW, scaleH);

      ctx.lineWidth = 1.5 / (transformRef.current.zoom * fitScale);
      ctx.lineJoin = 'bevel';

      ctx.save();
      ctx.scale(fitScale, fitScale);
      ctx.translate(-cX, -cY);

      const path = new Path2D();
      currX = 0; currY = 0; currA = 0;
      path.moveTo(currX, currY);

      for (let i = 0; i < angleCascadeSeq.length; i++) {
        currA += (angleCascadeSeq[i] * Math.PI) / 180;
        currX += Math.cos(currA);
        currY += Math.sin(currA);
        path.lineTo(currX, currY);
      }

      ctx.strokeStyle = '#a855f7'; 
      ctx.stroke(path);
      ctx.restore();
    };

    const renderLSystemCurveFast = (data, colorStr, fractalType, tessellate, iterations) => {
      if (!data) return;
      
      let scaleW = data.maxX - data.minX || 1;
      let scaleH = data.maxY - data.minY || 1;
      let cX = data.minX + scaleW / 2;
      let cY = data.minY + scaleH / 2;
      
      let D, R, hilbertW;

      if (fractalType === 'koch') {
          D = Math.pow(3, iterations);
          R = D * Math.sqrt(3) / 3;
          cX = D / 2;
          cY = D * Math.sqrt(3) / 6;
          scaleW = 2 * R;
          scaleH = 2 * R;
      }

      if (tessellate === 1) {
          if (fractalType === 'dragon') {
              const maxR = Math.max(Math.abs(data.minX), Math.abs(data.maxX), Math.abs(data.minY), Math.abs(data.maxY));
              scaleW = maxR * 2.2; 
              scaleH = maxR * 2.2;
              cX = 0; cY = 0; 
          } else if (fractalType === 'hilbert') {
              const step = scaleW / (Math.pow(2, iterations) - 1);
              hilbertW = scaleW + step;
              scaleW = hilbertW * 2.1;
              scaleH = hilbertW * 2.1;
              cX = data.minX + hilbertW; 
              cY = data.minY + hilbertW;
          } else if (fractalType === 'koch') {
              scaleW *= 3; 
              scaleH *= 3;
          }
      }

      const fitScale = Math.min(canvas.width, canvas.height) * 0.7 / Math.max(scaleW, scaleH);

      ctx.lineWidth = 1.5 / (transformRef.current.zoom * fitScale);
      
      if (fractalType === 'squareKoch') {
          ctx.lineJoin = 'miter';
          ctx.lineCap = 'butt';
      } else {
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
      }

      ctx.save();
      ctx.scale(fitScale, fitScale);
      ctx.translate(-cX, -cY); 

      const path = new Path2D();
      if (data.count > 0) path.moveTo(data.vX[0], data.vY[0]);
      for (let i = 1; i < data.count; i++) {
        path.lineTo(data.vX[i], data.vY[i]);
      }

      if (tessellate === 1) {
        if (fractalType === 'dragon') {
            const colors = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b'];
            for (let i = 0; i < 4; i++) {
                ctx.save();
                ctx.rotate((Math.PI / 2) * i);
                ctx.strokeStyle = colors[i];
                ctx.stroke(path);
                ctx.restore();
            }
        } else if (fractalType === 'hilbert') {
            const colors = ['#ec4899', '#8b5cf6', '#06b6d4', '#14b8a6'];
            const offsets = [
                {x: 0, y: 0}, {x: hilbertW, y: 0},
                {x: 0, y: hilbertW}, {x: hilbertW, y: hilbertW}
            ];
            offsets.forEach((off, i) => {
                ctx.save();
                ctx.translate(off.x, off.y);
                ctx.strokeStyle = colors[i];
                ctx.stroke(path);
                ctx.restore();
            });
        } else if (fractalType === 'koch') {
            const colors = ['#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#10b981', '#f59e0b', '#eab308'];
            ctx.strokeStyle = colors[0];
            ctx.stroke(path);

            const angles = [-90, -30, 30, 90, 150, 210];
            angles.forEach((deg, i) => {
                const rad = deg * Math.PI / 180;
                const offX = 2 * R * Math.cos(rad);
                const offY = 2 * R * Math.sin(rad);
                
                ctx.save();
                ctx.translate(offX, offY);
                ctx.strokeStyle = colors[i+1];
                ctx.stroke(path);
                ctx.restore();
            });
        }
      } else {
        ctx.strokeStyle = colorStr;
        ctx.stroke(path);
      }
      
      ctx.restore();
    };

    const render = () => {
      if (!isDrawing) {
        isDrawing = true;
        
        const dpr = window.devicePixelRatio || 1;
        const downsample = isInteracting && !isIFS ? 2 : 1; 
        const effectiveDpr = dpr / downsample;

        const displayWidth = Math.floor(canvas.clientWidth * effectiveDpr);
        const displayHeight = Math.floor(canvas.clientHeight * effectiveDpr);
        const resized = canvas.width !== displayWidth || canvas.height !== displayHeight;
        
        if (resized) {
          canvas.width = displayWidth;
          canvas.height = displayHeight;
        }

        const tr = transformRef.current;
        const k = canvas.width / Math.max(1, canvas.clientWidth);   // canvas pixels per CSS pixel (the pan offset is in CSS pixels)
        
        ctx.fillStyle = '#0f172a'; 
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // IFS / Dots
        if (isIFS) {
            if (!isInteracting) generateIFSData();
            drawIFSBuffer(tr);
        } else {
            // Standard paths rely on Canvas scaling
            ctx.save();
            ctx.translate(canvas.width / 2, canvas.height / 2); 
            ctx.scale(tr.zoom, tr.zoom);
            ctx.translate(tr.x * k, tr.y * k);

            if (type === 'harmonicCascade') renderHarmonicCascade();
            if (type === 'angleCascade') renderAngleCascade();
            if (type === 'cascade') renderCascadeCurve();
            if (type === 'sequenceTree') renderSequenceTree();
            if (type === 'tower') renderSequenceTower();
            if (type === 'tree') renderTree();
            
            if (type === 'sierpinski') renderSierpinskiTriangle();
            if (type === 'carpet') renderSierpinskiCarpet();
            if (type === 'vicsek') renderVicsekFractal();
            
            if (type === 'phyllotaxis') renderPhyllotaxis();

            if (type === 'dragon') renderLSystemCurveFast(lsData, '#3b82f6', 'dragon', dragonConfig.tessellate, dragonConfig.iterations);
            if (type === 'koch') renderLSystemCurveFast(lsData, '#06b6d4', 'koch', kochConfig.tessellate, kochConfig.iterations); 
            if (type === 'squareKoch') renderLSystemCurveFast(lsData, '#f97316', 'squareKoch', 0, squareKochConfig.iterations); 
            if (type === 'hilbert') renderLSystemCurveFast(lsData, '#ec4899', 'hilbert', hilbertConfig.tessellate, hilbertConfig.iterations); 
            if (type === 'levy') renderLSystemCurveFast(lsData, '#eab308', 'levy', 0, levyConfig.iterations); 
            if (type === 'arrowhead') renderLSystemCurveFast(lsData, '#ef4444', 'arrowhead', 0, arrowheadConfig.iterations); 
            if (type === 'gosper') renderLSystemCurveFast(lsData, '#10b981', 'gosper', 0, gosperConfig.iterations); 
            if (type === 'terdragon') renderLSystemCurveFast(lsData, '#6366f1', 'terdragon', 0, terdragonConfig.iterations); 

            ctx.restore();
        }

        isDrawing = false;
      }
      reqRef.current = requestAnimationFrame(render);
    };

    render();

    return () => cancelAnimationFrame(reqRef.current);
  }, [type, treeConfig, sequenceConfig, cascadeConfig, harmonicCascadeConfig, angleCascadeConfig, towerConfig, dragonConfig, kochConfig, squareKochConfig, hilbertConfig, levyConfig, arrowheadConfig, gosperConfig, terdragonConfig, sierpinskiConfig, carpetConfig, vicsekConfig, fernConfig, chaosSierpinskiConfig, phyllotaxisConfig, isInteracting]);

  return (
    <canvas 
      ref={canvasRef} 
      className="w-full h-full block absolute inset-0 touch-none bg-slate-900"
    />
  );
};

const CATEGORIES = [
  { id: 'webgl', label: 'Escape-Time', icon: Maximize },
  { id: 'geometry', label: 'Geometry', icon: Box },
  { id: 'curves', label: 'Curves', icon: Activity },
  { id: 'dots', label: 'Dots & Chaos', icon: Scan },
  { id: 'trees', label: 'Trees & Nature', icon: Trees },
  { id: 'experimental', label: 'Experimental', icon: Beaker }
];

const FRACTALS_BY_CAT = {
  webgl: [
    { id: 'mandelbrot', icon: Maximize, label: 'Mandelbrot' },
    { id: 'pendulum', icon: Activity, label: 'Double Pendulum' },
    { id: 'julia', icon: Zap, label: 'Julia Set' },
    { id: 'burningship', icon: Flame, label: 'Burning Ship' },
    { id: 'tricorn', icon: Target, label: 'Tricorn' }
  ],
  geometry: [
    { id: 'sierpinski', icon: Triangle, label: 'Sierpinski Triangle' },
    { id: 'carpet', icon: Grid3X3, label: 'Sierpinski Carpet' },
    { id: 'vicsek', icon: Crosshair, label: 'Vicsek Fractal' }
  ],
  curves: [
    { id: 'dragon', icon: Activity, label: 'Dragon Curve' },
    { id: 'koch', icon: Snowflake, label: 'Koch Snowflake' },
    { id: 'squareKoch', icon: Square, label: 'Square Koch' },
    { id: 'hilbert', icon: Grid3X3, label: 'Hilbert Curve' },
    { id: 'levy', icon: Wind, label: 'Lévy C Curve' },
    { id: 'arrowhead', icon: Triangle, label: 'Arrowhead Curve' },
    { id: 'gosper', icon: Hexagon, label: 'Gosper Flowsnake' },
    { id: 'terdragon', icon: Activity, label: 'Terdragon Curve' }
  ],
  dots: [
    { id: 'chaosSierpinski', icon: Triangle, label: 'Chaos Game N-Gon' },
    { id: 'fern', icon: Leaf, label: 'Barnsley Fern' }
  ],
  trees: [
    { id: 'tree', icon: Trees, label: 'Fractal Tree' },
    { id: 'sequenceTree', icon: Network, label: '2x, x Tree' }
  ],
  experimental: [
    { id: 'harmonicCascade', icon: Zap, label: 'Harmonic Cascade' },
    { id: 'phyllotaxis', icon: Sun, label: 'Phyllotaxis' },
    { id: 'angleCascade', icon: Compass, label: 'Angle Cascade' },
    { id: 'cascade', icon: Orbit, label: 'The Cascade' },
    { id: 'tower', icon: Layers, label: 'Sequence Tower' }
  ]
};

// --- MAIN APP COMPONENT ---
export default function App() {
  const [activeCategory, setActiveCategory] = useState('webgl');
  const [activeTab, setActiveTab] = useState(FRACTALS_BY_CAT.webgl[0].id);
  const [resetTrigger, setResetTrigger] = useState(0);
  const [showInfo, setShowInfo] = useState(false);
  const [isColored, setIsColored] = useState(true);

  // Fractal States
  const [juliaC, setJuliaC] = useState({ x: -0.8, y: 0.156 });
  const [pendulumC, setPendulumC] = useState({ dt: 0.05, maxIter: 500 });
  const [treeConfig, setTreeConfig] = useState({ branches: 2, angle: 45, depth: 13 });
  const [sequenceConfig, setSequenceConfig] = useState({ angle: 45, depth: 13 });
  const [towerConfig, setTowerConfig] = useState({ iterations: 11, proportional: 0 });
  const [cascadeConfig, setCascadeConfig] = useState({ iterations: 13, angle: 90, alternate: 0 });
  const [angleCascadeConfig, setAngleCascadeConfig] = useState({ iterations: 13, startAngle: 180, multiplier: 0.5 });
  const [harmonicCascadeConfig, setHarmonicCascadeConfig] = useState({ iterations: 14, baseAngle: 180 });
  
  // Curve & Geometry Configs
  const [sierpinskiConfig, setSierpinskiConfig] = useState({ iterations: 7 }); 
  const [carpetConfig, setCarpetConfig] = useState({ iterations: 5 }); 
  const [vicsekConfig, setVicsekConfig] = useState({ iterations: 5 }); 
  const [dragonConfig, setDragonConfig] = useState({ iterations: 14, angle: 90, tessellate: 0 }); 
  const [kochConfig, setKochConfig] = useState({ iterations: 6, tessellate: 0 }); 
  const [squareKochConfig, setSquareKochConfig] = useState({ iterations: 5 }); 
  const [hilbertConfig, setHilbertConfig] = useState({ iterations: 7, tessellate: 0 }); 
  const [levyConfig, setLevyConfig] = useState({ iterations: 14 }); 
  const [arrowheadConfig, setArrowheadConfig] = useState({ iterations: 8 }); 
  const [gosperConfig, setGosperConfig] = useState({ iterations: 5 }); 
  const [terdragonConfig, setTerdragonConfig] = useState({ iterations: 8 }); 
  
  // IFS & Natural Configs
  const [fernConfig, setFernConfig] = useState({ points: 25000 }); 
  const [chaosSierpinskiConfig, setChaosSierpinskiConfig] = useState({ points: 25000, vertices: 3, jumpRatio: 0.5 });
  const [phyllotaxisConfig, setPhyllotaxisConfig] = useState({ seeds: 5000, angle: 137.508, spread: 5 });

  const infoTexts = {
    pendulum: "The Double Pendulum is a chaotic system. This fractal maps the starting angle of the first pendulum to the X-axis and the second to the Y-axis. The color represents how fast the pendulum spins out of control. TAP ANYWHERE to magically trace the actual physical trajectory from those angles!",
    mandelbrot: "The Mandelbrot set boundary is infinitely complex. Zooming requires extreme precision—this viewer dynamically shifts from standard to double-precision math to allow you to zoom infinitely deeper without blocky artifacting!",
    julia: "Named after Gaston Julia who studied them in the early 1900s. Every point 'c' in the Mandelbrot set defines a unique, connected Julia set. Try adjusting the constants!",
    burningship: "Created by Michael Michelitsch and Otto E. Rössler in 1992. It's generated by taking the absolute values of the coordinates before squaring them, resulting in a shape that looks like a fiery alien armada!",
    tricorn: "Also known as the Mandelbar set. It is created using the exact same formula as the Mandelbrot set, but using the complex conjugate at each step. This simple twist creates a 3-lobed fractal hat!",
    sierpinski: "The Sierpinski Triangle is a classic geometric fractal. It perfectly visualizes the odd numbers found inside Pascal's Triangle!",
    carpet: "The Sierpinski Carpet is a 2D generalization of the Cantor set. If you repeat this process in 3D using cubes, you create the famous Menger Sponge!",
    vicsek: "Also known as the Box Fractal. It is created by dividing a square into 9 smaller squares and removing the 4 corner squares. It looks like a beautiful, infinite cross-stitch pattern.",
    fern: "The Barnsley Fern is mathematically unique here! It uses an Iterated Function System (IFS). Random math formulas repeatedly plot microscopic dots into a 3-million point persistent buffer. You can now pan and zoom infinitely without erasing the drawing!",
    chaosSierpinski: "This perfect fractal is generated completely by random chaos! Rule: Pick a random vertex, jump exactly a given ratio towards it, draw a dot, and repeat. Try making a square with a jump ratio of 0.66!",
    phyllotaxis: "Phyllotaxis visualizes how nature packs seeds in sunflowers and pinecones. The arrangement relies heavily on the 'Golden Angle' (roughly 137.5 degrees). Change the angle even slightly to watch the spirals completely reorganize!",
    tower: "You imagined taking your sequence (4, 2, 2, 1...) and stacking them like blocks! This visualizer stacks the blocks vertically. Watch how the over-hanging 'balconies' form beautiful geometric pagodas.",
    angleCascade: "Your custom invention! It generates a fractal by taking a starting angle and repeatedly splitting it into itself and a multiplier (x -> x, 0.5x). It then draws a line by continuously rotating by those angles and moving forward.",
    harmonicCascade: "You theorized a curve where the sequence number becomes the divisor of the angle (Angle = Base / Sequence). This generates a stunning, infinitely curling Nautilus shell that spirals inward beautifully!",
    cascade: "A fractal generated by treating your sequence (1 -> 2,1 -> 4,2,2,1) as line lengths. Because the sequence scales down recursively, mapping it to a continuous line draws a stunning nautilus-like fractal spiral!",
    tree: "A classic recursive fractal. Changing the branch count and spread angle reveals how nature uses simple iterative rules to build incredibly complex structures like lungs, rivers, and trees.",
    sequenceTree: "A custom asymmetric fractal built off the rule 'every segment branches into 2x and x'. Because the left branch is always twice as long as the right branch, it creates a sweeping, wind-blown pattern!",
    dragon: "The Heighway Dragon curve famously tiles the plane seamlessly. Turn on Tessellate to watch 4 curves interlock flawlessly!",
    koch: "The classic Koch Snowflake is a continuous curve that never intersects itself. Turn on Tessellate to see how copies form a perfectly interlocking crystalline lattice.",
    squareKoch: "You requested a Koch curve but with square bumps (_|¯|_) instead of triangles! This is mathematically known as the Quadratic Koch Curve. When arranged in a closed loop like this, it forms a Quadratic Koch Island.",
    hilbert: "A continuous space-filling curve. With Tessellate turned on, you can clearly see how blocks perfectly link into larger continuous blocks to fill the 2D plane.",
    levy: "The Lévy C curve is an intricate fractal that looks a bit like ornate lacework or curling ocean waves. It is built by repeatedly replacing straight lines with a right-angled 'bump'.",
    arrowhead: "This is a single, continuous, non-intersecting line that traces out the exact shape of a Sierpinski Triangle!",
    gosper: "Also affectionately known as the 'Flowsnake'. Most space-filling curves use squares, but the Gosper curve flawlessly fills a 2D space using a hexagonal grid, giving it a beautifully organic, wiggling shape.",
    terdragon: "The Terdragon curve is generated by an unbelievably simple substitution rule: F -> F+F-F. Despite this simplicity, it creates a dense, complex, honeycomb-like dragon structure."
  };

  const handleCategoryChange = (catId) => {
    setActiveCategory(catId);
    setActiveTab(FRACTALS_BY_CAT[catId][0].id);
    setResetTrigger(prev => prev + 1);
  };

  const handleReset = () => {
    setResetTrigger(prev => prev + 1);
  };

  const handlePointSelect = (x, y) => {
    if (activeTab === 'mandelbrot' || activeTab === 'tricorn') {
      setJuliaC({ x, y });
      setActiveTab('julia');
    }
  };

  const isWebGLTab = ['mandelbrot', 'julia', 'burningship', 'tricorn', 'pendulum'].includes(activeTab);
  const currentFractalList = FRACTALS_BY_CAT[activeCategory];
  const activeFractalObj = currentFractalList.find(f => f.id === activeTab) || currentFractalList[0];

  return (
    <div className="flex flex-col h-screen w-full bg-slate-950 text-slate-100 font-sans overflow-hidden select-none">
      
      {/* Top Navigation Bar - Categories */}
      <div className="relative z-20 flex items-center justify-between px-4 py-2 bg-slate-900 border-b border-slate-800 shrink-0">
        <div className="flex space-x-1 sm:space-x-2 overflow-x-auto hide-scrollbar flex-1">
          {CATEGORIES.map(cat => {
            const Icon = cat.icon;
            const isActive = activeCategory === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => handleCategoryChange(cat.id)}
                className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-full transition-all whitespace-nowrap border ${
                  isActive ? 'bg-slate-800 border-indigo-500/50 text-indigo-300 shadow-sm' : 'bg-transparent border-transparent text-slate-500 hover:text-slate-300'
                }`}
              >
                <Icon size={16} />
                <span className="text-xs font-semibold uppercase tracking-wider">{cat.label}</span>
              </button>
            )
          })}
        </div>
        <div className="flex items-center space-x-1 shrink-0 pl-2 border-l border-slate-800">
           <button onClick={() => setShowInfo(!showInfo)} className={`p-1.5 rounded-full transition-colors ${showInfo ? 'bg-indigo-500/20 text-indigo-400' : 'text-slate-500 hover:bg-slate-800 hover:text-slate-300'}`}>
            <Info size={18} />
          </button>
          <button onClick={handleReset} className="p-1.5 text-slate-500 hover:text-slate-300 hover:bg-slate-800 rounded-full transition-colors" title="Reset View">
            <RotateCcw size={18} />
          </button>
        </div>
      </div>

      {/* Sub Navigation Bar - Fractals */}
      <div className="relative z-20 flex items-center px-4 py-2 bg-slate-900/80 backdrop-blur-md border-b border-slate-800/50 shadow-sm shrink-0">
        <div className="flex space-x-1 sm:space-x-3 overflow-x-auto hide-scrollbar w-full">
          {currentFractalList.map(tab => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => { setActiveTab(tab.id); setResetTrigger(prev => prev + 1); }}
                className={`flex items-center space-x-2 px-3 py-1.5 rounded-lg transition-all whitespace-nowrap ${
                  isActive ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon size={16} />
                <span className="text-sm font-medium">{tab.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="relative flex-1 w-full h-full overflow-hidden">
        
        {/* Render Active Fractal */}
        {isWebGLTab ? (
          <WebGLFractal 
            type={activeTab} 
            juliaC={juliaC} 
            pendulumC={pendulumC}
            isColored={isColored}
            resetTrigger={resetTrigger} 
            onPointSelect={handlePointSelect}
          />
        ) : (
          <CanvasFractal2D 
            type={activeTab} 
            treeConfig={treeConfig} 
            sequenceConfig={sequenceConfig}
            cascadeConfig={cascadeConfig}
            harmonicCascadeConfig={harmonicCascadeConfig}
            angleCascadeConfig={angleCascadeConfig}
            towerConfig={towerConfig}
            dragonConfig={dragonConfig} 
            kochConfig={kochConfig}
            squareKochConfig={squareKochConfig}
            hilbertConfig={hilbertConfig}
            levyConfig={levyConfig}
            arrowheadConfig={arrowheadConfig}
            gosperConfig={gosperConfig}
            terdragonConfig={terdragonConfig}
            sierpinskiConfig={sierpinskiConfig}
            carpetConfig={carpetConfig}
            vicsekConfig={vicsekConfig}
            fernConfig={fernConfig}
            chaosSierpinskiConfig={chaosSierpinskiConfig}
            phyllotaxisConfig={phyllotaxisConfig}
            resetTrigger={resetTrigger} 
          />
        )}

        {/* Info Overlay */}
        {showInfo && (
          <div className="absolute top-4 left-4 right-4 md:right-auto md:w-96 p-4 bg-slate-900/90 backdrop-blur border border-slate-700 rounded-xl shadow-2xl z-30 animate-in fade-in slide-in-from-top-4">
            <h3 className="text-lg font-bold text-indigo-400 mb-2">{activeFractalObj.label}</h3>
            <p className="text-sm text-slate-300 leading-relaxed">
              {infoTexts[activeTab]}
            </p>
            <p className="text-xs text-slate-500 mt-3 flex items-center">
               <Maximize size={12} className="mr-1"/> Tip: Drag to pan, pinch or scroll to zoom.
            </p>
          </div>
        )}

        {/* Floating Controls Overlay */}
        <div className="absolute bottom-6 left-1/2 transform -translate-x-1/2 w-[90%] max-w-md bg-slate-900/85 backdrop-blur-xl border border-slate-700/50 rounded-2xl shadow-2xl p-5 z-20 max-h-[40vh] overflow-y-auto hide-scrollbar">
          <div className="flex items-center space-x-2 mb-4 text-indigo-300 sticky top-0 bg-slate-900/85 backdrop-blur-xl pb-2 z-10">
            <Settings2 size={18} />
            <h2 className="font-semibold text-sm tracking-wide uppercase">Parameters</h2>
          </div>

          <div className="space-y-5">
            {(activeTab === 'mandelbrot' || activeTab === 'tricorn') && (
              <div className="text-center flex flex-col items-center text-slate-300 text-sm py-2">
                <Link size={24} className="mb-2 text-indigo-400 animate-pulse" />
                <p><strong>Interactive Connection!</strong></p>
                <p className="text-slate-400 mt-1">Tap anywhere on this fractal to instantly generate its specific Julia Set.</p>
              </div>
            )}
            
            {activeTab === 'burningship' && (
              <div className="text-center text-slate-400 text-sm py-2">
                Look for tiny fiery ship armadas by zooming into the "masts" on the left!
              </div>
            )}

            {activeTab === 'pendulum' && (
              <>
                <div className="text-center flex flex-col items-center text-slate-300 text-sm py-2">
                  <Scan size={24} className="mb-2 text-rose-400 animate-pulse" />
                  <p><strong>Interactive Physics Tracer!</strong></p>
                  <p className="text-slate-400 mt-1">Tap ANYWHERE on the map to trace the physical path and synthesize stereo audio waves!</p>
                </div>
                <div className="flex space-x-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Frames (Detail)</label>
                      <span className="text-rose-400">{pendulumC.maxIter}</span>
                    </div>
                    <input 
                      type="range" min="50" max="1500" step="50" 
                      value={pendulumC.maxIter} onChange={e => setPendulumC({...pendulumC, maxIter: parseInt(e.target.value)})}
                      className="w-full accent-rose-500"
                    />
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Time Step (dt)</label>
                      <span className="text-rose-400">{pendulumC.dt.toFixed(3)}</span>
                    </div>
                    <input 
                      type="range" min="0.01" max="0.1" step="0.005" 
                      value={pendulumC.dt} onChange={e => setPendulumC({...pendulumC, dt: parseFloat(e.target.value)})}
                      className="w-full accent-rose-500"
                    />
                  </div>
                </div>
              </>
            )}

            {activeTab === 'julia' && (
              <>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Real Constant (C)</label>
                    <span className="text-indigo-400">{juliaC.x.toFixed(3)}</span>
                  </div>
                  <input 
                    type="range" min="-1" max="1" step="0.001" 
                    value={juliaC.x} onChange={e => setJuliaC({...juliaC, x: parseFloat(e.target.value)})}
                    className="w-full accent-indigo-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Imaginary Constant (C)</label>
                    <span className="text-indigo-400">{juliaC.y.toFixed(3)}</span>
                  </div>
                  <input 
                    type="range" min="-1" max="1" step="0.001" 
                    value={juliaC.y} onChange={e => setJuliaC({...juliaC, y: parseFloat(e.target.value)})}
                    className="w-full accent-indigo-500"
                  />
                </div>
              </>
            )}

            {isWebGLTab && (
              <div className="space-y-1.5 pt-4 border-t border-slate-800">
                <div className="flex justify-between text-xs font-medium">
                  <label className="text-slate-300">Color / Shading</label>
                  <span className={isColored ? 'text-indigo-400 font-bold' : 'text-slate-500'}>
                    {isColored ? 'ON' : 'OFF'}
                  </span>
                </div>
                <input 
                  type="range" min="0" max="1" step="1" 
                  value={isColored ? 1 : 0} onChange={e => setIsColored(parseInt(e.target.value) === 1)}
                  className="w-full accent-indigo-500"
                />
              </div>
            )}

            {activeTab === 'sierpinski' && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <label className="text-slate-300">Iterations (Detail)</label>
                  <span className="text-teal-400">{sierpinskiConfig.iterations}</span>
                </div>
                <input 
                  type="range" min="0" max="10" step="1" 
                  value={sierpinskiConfig.iterations} onChange={e => setSierpinskiConfig({...sierpinskiConfig, iterations: parseInt(e.target.value)})}
                  className="w-full accent-teal-500"
                />
              </div>
            )}

            {activeTab === 'carpet' && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <label className="text-slate-300">Iterations (Detail)</label>
                  <span className="text-violet-400">{carpetConfig.iterations}</span>
                </div>
                <input 
                  type="range" min="0" max="6" step="1" 
                  value={carpetConfig.iterations} onChange={e => setCarpetConfig({...carpetConfig, iterations: parseInt(e.target.value)})}
                  className="w-full accent-violet-500"
                />
              </div>
            )}

            {activeTab === 'vicsek' && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <label className="text-slate-300">Iterations (Detail)</label>
                  <span className="text-sky-400">{vicsekConfig.iterations}</span>
                </div>
                <input 
                  type="range" min="0" max="6" step="1" 
                  value={vicsekConfig.iterations} onChange={e => setVicsekConfig({...vicsekConfig, iterations: parseInt(e.target.value)})}
                  className="w-full accent-sky-500"
                />
              </div>
            )}

            {activeTab === 'levy' && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <label className="text-slate-300">Iterations (Detail)</label>
                  <span className="text-amber-400">{levyConfig.iterations}</span>
                </div>
                <input 
                  type="range" min="1" max="21" step="1" 
                  value={levyConfig.iterations} onChange={e => setLevyConfig({...levyConfig, iterations: parseInt(e.target.value)})}
                  className="w-full accent-amber-500"
                />
              </div>
            )}

            {activeTab === 'arrowhead' && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <label className="text-slate-300">Iterations (Detail)</label>
                  <span className="text-red-400">{arrowheadConfig.iterations}</span>
                </div>
                <input 
                  type="range" min="1" max="12" step="1" 
                  value={arrowheadConfig.iterations} onChange={e => setArrowheadConfig({...arrowheadConfig, iterations: parseInt(e.target.value)})}
                  className="w-full accent-red-500"
                />
              </div>
            )}

            {activeTab === 'gosper' && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <label className="text-slate-300">Iterations (Detail)</label>
                  <span className="text-emerald-400">{gosperConfig.iterations}</span>
                </div>
                <input 
                  type="range" min="1" max="8" step="1" 
                  value={gosperConfig.iterations} onChange={e => setGosperConfig({...gosperConfig, iterations: parseInt(e.target.value)})}
                  className="w-full accent-emerald-500"
                />
              </div>
            )}

            {activeTab === 'terdragon' && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <label className="text-slate-300">Iterations (Detail)</label>
                  <span className="text-indigo-400">{terdragonConfig.iterations}</span>
                </div>
                <input 
                  type="range" min="1" max="13" step="1" 
                  value={terdragonConfig.iterations} onChange={e => setTerdragonConfig({...terdragonConfig, iterations: parseInt(e.target.value)})}
                  className="w-full accent-indigo-500"
                />
              </div>
            )}

            {activeTab === 'fern' && (
              <>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Speed (Dots/Frame)</label>
                    <span className="text-emerald-400">{fernConfig.points.toLocaleString()}</span>
                  </div>
                  <input 
                    type="range" min="1000" max="250000" step="5000" 
                    value={fernConfig.points} onChange={e => setFernConfig({...fernConfig, points: parseInt(e.target.value)})}
                    className="w-full accent-emerald-500"
                  />
                </div>
              </>
            )}

            {activeTab === 'chaosSierpinski' && (
              <>
                <div className="flex space-x-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Vertices (N-Gon)</label>
                      <span className="text-cyan-400">{chaosSierpinskiConfig.vertices}</span>
                    </div>
                    <input 
                      type="range" min="3" max="8" step="1" 
                      value={chaosSierpinskiConfig.vertices} onChange={e => setChaosSierpinskiConfig({...chaosSierpinskiConfig, vertices: parseInt(e.target.value)})}
                      className="w-full accent-cyan-500"
                    />
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Jump Ratio</label>
                      <span className="text-cyan-400">{chaosSierpinskiConfig.jumpRatio.toFixed(2)}</span>
                    </div>
                    <input 
                      type="range" min="0.1" max="0.9" step="0.01" 
                      value={chaosSierpinskiConfig.jumpRatio} onChange={e => setChaosSierpinskiConfig({...chaosSierpinskiConfig, jumpRatio: parseFloat(e.target.value)})}
                      className="w-full accent-cyan-500"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Speed (Dots/Frame)</label>
                    <span className="text-cyan-400">{chaosSierpinskiConfig.points.toLocaleString()}</span>
                  </div>
                  <input 
                    type="range" min="1000" max="250000" step="5000" 
                    value={chaosSierpinskiConfig.points} onChange={e => setChaosSierpinskiConfig({...chaosSierpinskiConfig, points: parseInt(e.target.value)})}
                    className="w-full accent-cyan-500"
                  />
                </div>
              </>
            )}

            {activeTab === 'phyllotaxis' && (
              <>
                <div className="flex space-x-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Total Seeds</label>
                      <span className="text-yellow-400">{phyllotaxisConfig.seeds}</span>
                    </div>
                    <input 
                      type="range" min="100" max="25000" step="100" 
                      value={phyllotaxisConfig.seeds} onChange={e => setPhyllotaxisConfig({...phyllotaxisConfig, seeds: parseInt(e.target.value)})}
                      className="w-full accent-yellow-500"
                    />
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Spread</label>
                      <span className="text-yellow-400">{phyllotaxisConfig.spread}px</span>
                    </div>
                    <input 
                      type="range" min="1" max="15" step="1" 
                      value={phyllotaxisConfig.spread} onChange={e => setPhyllotaxisConfig({...phyllotaxisConfig, spread: parseInt(e.target.value)})}
                      className="w-full accent-yellow-500"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Golden Angle</label>
                    <span className="text-yellow-400">{phyllotaxisConfig.angle.toFixed(3)}°</span>
                  </div>
                  <input 
                    type="range" min="135" max="140" step="0.001" 
                    value={phyllotaxisConfig.angle} onChange={e => setPhyllotaxisConfig({...phyllotaxisConfig, angle: parseFloat(e.target.value)})}
                    className="w-full accent-yellow-500"
                  />
                </div>
              </>
            )}

            {activeTab === 'tower' && (
              <>
                <div className="flex space-x-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Iterations (Detail)</label>
                      <span className="text-green-400">{towerConfig.iterations}</span>
                    </div>
                    <input 
                      type="range" min="1" max="18" step="1" 
                      value={towerConfig.iterations} onChange={e => setTowerConfig({...towerConfig, iterations: parseInt(e.target.value)})}
                      className="w-full accent-green-500"
                    />
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Proportional Height</label>
                      <span className={towerConfig.proportional === 1 ? 'text-green-400 font-bold' : 'text-slate-500'}>
                        {towerConfig.proportional === 1 ? 'ON' : 'OFF'}
                      </span>
                    </div>
                    <input 
                      type="range" min="0" max="1" step="1" 
                      value={towerConfig.proportional} onChange={e => setTowerConfig({...towerConfig, proportional: parseInt(e.target.value)})}
                      className="w-full accent-green-500"
                    />
                  </div>
                </div>
              </>
            )}

            {activeTab === 'harmonicCascade' && (
              <>
                <div className="flex space-x-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Iterations</label>
                      <span className="text-amber-400">{harmonicCascadeConfig.iterations}</span>
                    </div>
                    <input 
                      type="range" min="1" max="18" step="1" 
                      value={harmonicCascadeConfig.iterations} onChange={e => setHarmonicCascadeConfig({...harmonicCascadeConfig, iterations: parseInt(e.target.value)})}
                      className="w-full accent-amber-500"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Base Angle</label>
                    <span className="text-amber-400">{harmonicCascadeConfig.baseAngle}°</span>
                  </div>
                  <input 
                    type="range" min="0" max="360" step="1" 
                    value={harmonicCascadeConfig.baseAngle} onChange={e => setHarmonicCascadeConfig({...harmonicCascadeConfig, baseAngle: parseInt(e.target.value)})}
                    className="w-full accent-amber-500"
                  />
                  <p className="text-center text-xs text-slate-500 mt-2">Turn = BaseAngle ÷ SequenceValue</p>
                </div>
              </>
            )}

            {activeTab === 'angleCascade' && (
              <>
                <div className="flex space-x-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Iterations</label>
                      <span className="text-purple-400">{angleCascadeConfig.iterations}</span>
                    </div>
                    <input 
                      type="range" min="1" max="18" step="1" 
                      value={angleCascadeConfig.iterations} onChange={e => setAngleCascadeConfig({...angleCascadeConfig, iterations: parseInt(e.target.value)})}
                      className="w-full accent-purple-500"
                    />
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Angle Multiplier</label>
                      <span className="text-purple-400">{angleCascadeConfig.multiplier.toFixed(2)}x</span>
                    </div>
                    <input 
                      type="range" min="0.1" max="1" step="0.05" 
                      value={angleCascadeConfig.multiplier} onChange={e => setAngleCascadeConfig({...angleCascadeConfig, multiplier: parseFloat(e.target.value)})}
                      className="w-full accent-purple-500"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Starting Angle</label>
                    <span className="text-purple-400">{angleCascadeConfig.startAngle}°</span>
                  </div>
                  <input 
                    type="range" min="0" max="360" step="1" 
                    value={angleCascadeConfig.startAngle} onChange={e => setAngleCascadeConfig({...angleCascadeConfig, startAngle: parseInt(e.target.value)})}
                    className="w-full accent-purple-500"
                  />
                </div>
              </>
            )}

            {activeTab === 'cascade' && (
              <>
                <div className="flex space-x-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Iterations</label>
                      <span className="text-rose-400">{cascadeConfig.iterations}</span>
                    </div>
                    <input 
                      type="range" min="1" max="18" step="1" 
                      value={cascadeConfig.iterations} onChange={e => setCascadeConfig({...cascadeConfig, iterations: parseInt(e.target.value)})}
                      className="w-full accent-rose-500"
                    />
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Alternating Turn</label>
                      <span className={cascadeConfig.alternate === 1 ? 'text-rose-400 font-bold' : 'text-slate-500'}>
                        {cascadeConfig.alternate === 1 ? 'ON' : 'OFF'}
                      </span>
                    </div>
                    <input 
                      type="range" min="0" max="1" step="1" 
                      value={cascadeConfig.alternate} onChange={e => setCascadeConfig({...cascadeConfig, alternate: parseInt(e.target.value)})}
                      className="w-full accent-rose-500"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Turn Angle</label>
                    <span className="text-rose-400">{cascadeConfig.angle}°</span>
                  </div>
                  <input 
                    type="range" min="0" max="360" step="1" 
                    value={cascadeConfig.angle} onChange={e => setCascadeConfig({...cascadeConfig, angle: parseInt(e.target.value)})}
                    className="w-full accent-rose-500"
                  />
                </div>
              </>
            )}

            {activeTab === 'tree' && (
              <>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Spread Angle</label>
                    <span className="text-emerald-400">{treeConfig.angle}°</span>
                  </div>
                  <input 
                    type="range" min="0" max="360" step="1" 
                    value={treeConfig.angle} onChange={e => setTreeConfig({...treeConfig, angle: parseInt(e.target.value)})}
                    className="w-full accent-emerald-500"
                  />
                </div>
                <div className="flex space-x-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Branches</label>
                      <span className="text-emerald-400">{treeConfig.branches}</span>
                    </div>
                    <input 
                      type="range" min="1" max="6" step="1" 
                      value={treeConfig.branches} 
                      onChange={e => {
                        const b = parseInt(e.target.value);
                        const maxD = b > 4 ? 6 : b > 2 ? 10 : 15;
                        setTreeConfig({...treeConfig, branches: b, depth: Math.min(treeConfig.depth, maxD)});
                      }}
                      className="w-full accent-emerald-500"
                    />
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Depth</label>
                      <span className="text-emerald-400">{treeConfig.depth}</span>
                    </div>
                    <input 
                      type="range" min="1" max={treeConfig.branches > 4 ? 6 : treeConfig.branches > 2 ? 10 : 15} step="1" 
                      value={treeConfig.depth} onChange={e => setTreeConfig({...treeConfig, depth: parseInt(e.target.value)})}
                      className="w-full accent-emerald-500"
                    />
                  </div>
                </div>
              </>
            )}

            {activeTab === 'sequenceTree' && (
              <>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Spread Angle</label>
                    <span className="text-amber-400">{sequenceConfig.angle}°</span>
                  </div>
                  <input 
                    type="range" min="0" max="180" step="1" 
                    value={sequenceConfig.angle} onChange={e => setSequenceConfig({...sequenceConfig, angle: parseInt(e.target.value)})}
                    className="w-full accent-amber-500"
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Depth</label>
                    <span className="text-amber-400">{sequenceConfig.depth}</span>
                  </div>
                  <input 
                    type="range" min="1" max="18" step="1" 
                    value={sequenceConfig.depth} onChange={e => setSequenceConfig({...sequenceConfig, depth: parseInt(e.target.value)})}
                    className="w-full accent-amber-500"
                  />
                </div>
              </>
            )}

            {activeTab === 'dragon' && (
              <>
                <div className="flex space-x-4">
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Iterations</label>
                      <span className="text-blue-400">{dragonConfig.iterations}</span>
                    </div>
                    <input 
                      type="range" min="1" max="20" step="1" 
                      value={dragonConfig.iterations} onChange={e => setDragonConfig({...dragonConfig, iterations: parseInt(e.target.value)})}
                      className="w-full accent-blue-500"
                    />
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <div className="flex justify-between text-xs font-medium">
                      <label className="text-slate-300">Tessellate</label>
                      <span className={dragonConfig.tessellate === 1 ? 'text-blue-400 font-bold' : 'text-slate-500'}>
                        {dragonConfig.tessellate === 1 ? 'ON' : 'OFF'}
                      </span>
                    </div>
                    <input 
                      type="range" min="0" max="1" step="1" 
                      value={dragonConfig.tessellate} onChange={e => setDragonConfig({...dragonConfig, tessellate: parseInt(e.target.value)})}
                      className="w-full accent-blue-500"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Turn Angle</label>
                    <span className="text-blue-400">{dragonConfig.angle}°</span>
                  </div>
                  <input 
                    type="range" min="0" max="180" step="1" 
                    value={dragonConfig.angle} onChange={e => setDragonConfig({...dragonConfig, angle: parseInt(e.target.value)})}
                    className="w-full accent-blue-500"
                  />
                </div>
              </>
            )}
            
            {activeTab === 'koch' && (
              <div className="flex space-x-4">
                <div className="space-y-1.5 flex-1">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Iterations (Detail)</label>
                    <span className="text-cyan-400">{kochConfig.iterations}</span>
                  </div>
                  <input 
                    type="range" min="0" max="10" step="1" 
                    value={kochConfig.iterations} onChange={e => setKochConfig({...kochConfig, iterations: parseInt(e.target.value)})}
                    className="w-full accent-cyan-500"
                  />
                </div>
                <div className="space-y-1.5 flex-1">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Tessellate Mode</label>
                    <span className={kochConfig.tessellate === 1 ? 'text-cyan-400 font-bold' : 'text-slate-500'}>
                      {kochConfig.tessellate === 1 ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <input 
                    type="range" min="0" max="1" step="1" 
                    value={kochConfig.tessellate} onChange={e => setKochConfig({...kochConfig, tessellate: parseInt(e.target.value)})}
                    className="w-full accent-cyan-500"
                  />
                </div>
              </div>
            )}

            {activeTab === 'squareKoch' && (
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-medium">
                  <label className="text-slate-300">Iterations (Detail)</label>
                  <span className="text-orange-400">{squareKochConfig.iterations}</span>
                </div>
                <input 
                  type="range" min="0" max="7" step="1" 
                  value={squareKochConfig.iterations} onChange={e => setSquareKochConfig({...squareKochConfig, iterations: parseInt(e.target.value)})}
                  className="w-full accent-orange-500"
                />
              </div>
            )}

            {activeTab === 'hilbert' && (
              <div className="flex space-x-4">
                <div className="space-y-1.5 flex-1">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Iterations (Detail)</label>
                    <span className="text-pink-400">{hilbertConfig.iterations}</span>
                  </div>
                  <input 
                    type="range" min="1" max="11" step="1" 
                    value={hilbertConfig.iterations} onChange={e => setHilbertConfig({...hilbertConfig, iterations: parseInt(e.target.value)})}
                    className="w-full accent-pink-500"
                  />
                </div>
                <div className="space-y-1.5 flex-1">
                  <div className="flex justify-between text-xs font-medium">
                    <label className="text-slate-300">Tessellate</label>
                    <span className={hilbertConfig.tessellate === 1 ? 'text-pink-400 font-bold' : 'text-slate-500'}>
                      {hilbertConfig.tessellate === 1 ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <input 
                    type="range" min="0" max="1" step="1" 
                    value={hilbertConfig.tessellate} onChange={e => setHilbertConfig({...hilbertConfig, tessellate: parseInt(e.target.value)})}
                    className="w-full accent-pink-500"
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <style dangerouslySetInnerHTML={{__html: `
        .hide-scrollbar::-webkit-scrollbar {
          display: none;
        }
        .hide-scrollbar {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }
        input[type=range] {
          -webkit-appearance: none;
          background: #334155;
          height: 6px;
          border-radius: 3px;
        }
        input[type=range]::-webkit-slider-thumb {
          -webkit-appearance: none;
          height: 16px;
          width: 16px;
          border-radius: 50%;
          background: currentColor;
          cursor: pointer;
          border: 2px solid #fff;
          box-shadow: 0 0 10px rgba(0,0,0,0.5);
        }
      `}} />
    </div>
  );
}