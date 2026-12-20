const marginMotion = (() => {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let cleanup = () => {};

  const vertexSource = `
    attribute vec2 position;
    varying vec2 uv;
    void main() {
      uv = position * .5 + .5;
      gl_Position = vec4(position, 0.0, 1.0);
    }
  `;

  const fragmentSource = `
    precision mediump float;
    varying vec2 uv;
    uniform sampler2D artwork;
    uniform vec2 resolution;
    uniform vec2 imageSize;
    uniform vec2 pointer;
    uniform float elapsed;
    uniform float engagement;

    void main() {
      float screenRatio = resolution.x / resolution.y;
      float imageRatio = imageSize.x / imageSize.y;
      vec2 crop = vec2(min(1.0, screenRatio / imageRatio), min(1.0, imageRatio / screenRatio));
      vec2 p = .5 + (uv - .5) * crop * .90;
      float t = elapsed * .40;

      // Two interlocking waves bend the original texture across the canvas.
      vec2 flow = vec2(
        sin(p.y * 12.0 + sin(p.x * 7.0 + t) * 1.8 - t),
        cos(p.x * 10.0 + cos(p.y * 8.0 - t * .8) * 1.7 + t)
      );
      vec2 detail = vec2(sin(p.y * 25.0 + p.x * 8.0 - t * 1.7), cos(p.x * 22.0 - p.y * 9.0 + t * 1.2));
      vec2 displacement = flow * .025 + detail * .009;

      // The pointer pushes and bends nearby light instead of moving the whole image.
      vec2 delta = uv - pointer;
      delta.x *= clamp(screenRatio, .7, 2.5);
      float distanceToPointer = length(delta);
      float influence = exp(-distanceToPointer * distanceToPointer * 8.0) * engagement;
      vec2 tangent = vec2(-delta.y, delta.x);
      displacement += (delta * .08 + tangent * .055 * sin(distanceToPointer * 12.0 - t * 2.0)) * influence;
      p = clamp(p + displacement, .004, .996);

      vec3 color = texture2D(artwork, p).rgb;
      float pulse = .96 + .08 * sin(t + p.x * 7.0 + p.y * 4.0);
      color *= pulse;
      color += vec3(.10, .16, .01) * influence * .24;
      gl_FragColor = vec4(color, 1.0);
    }
  `;

  function createShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
    gl.deleteShader(shader);
    return null;
  }

  function mountFluid(hero) {
    const art = hero.querySelector('.hero-art');
    const canvas = document.createElement('canvas');
    canvas.className = 'fluid-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    art.append(canvas);

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power'
    });
    if (!gl) { canvas.remove(); return () => {}; }

    const vertex = createShader(gl, gl.VERTEX_SHADER, vertexSource);
    const fragment = createShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
    if (!vertex || !fragment) { canvas.remove(); return () => {}; }

    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      canvas.remove();
      return () => {};
    }
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.useProgram(program);

    const positions = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, positions);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position);
    gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const uniforms = Object.fromEntries(
      ['artwork', 'resolution', 'imageSize', 'pointer', 'elapsed', 'engagement'].map(name => [name, gl.getUniformLocation(program, name)])
    );
    gl.uniform1i(uniforms.artwork, 0);

    const image = new Image();
    const target = { x: .5, y: .5, active: 0 };
    const pointer = { x: .5, y: .5, active: 0 };
    let frame = 0;
    let visible = true;
    let loaded = false;
    let disposed = false;
    let lastTime = 0;
    let animationTime = 0;

    function resize() {
      const width = art.clientWidth;
      const height = art.clientHeight;
      if (!width || !height) return;
      // Bound the pixel count on high-DPI and large screens.
      const scale = Math.min(window.devicePixelRatio || 1, 1.25, Math.sqrt(1800000 / (width * height)));
      const pixelWidth = Math.max(1, Math.round(width * scale));
      const pixelHeight = Math.max(1, Math.round(height * scale));
      if (canvas.width === pixelWidth && canvas.height === pixelHeight) return;
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
      gl.viewport(0, 0, pixelWidth, pixelHeight);
      gl.uniform2f(uniforms.resolution, pixelWidth, pixelHeight);
    }

    function stop() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      lastTime = 0;
    }

    function draw(now) {
      frame = 0;
      if (disposed || !loaded || !visible || document.hidden || reducedMotion.matches) return;
      const delta = lastTime ? Math.min((now - lastTime) / 1000, .05) : .016;
      lastTime = now;
      animationTime += delta;
      const smooth = 1 - Math.exp(-delta * 5);
      pointer.x += (target.x - pointer.x) * smooth;
      pointer.y += (target.y - pointer.y) * smooth;
      pointer.active += (target.active - pointer.active) * smooth;
      gl.uniform2f(uniforms.pointer, pointer.x, pointer.y);
      gl.uniform1f(uniforms.elapsed, animationTime);
      gl.uniform1f(uniforms.engagement, pointer.active);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      frame = requestAnimationFrame(draw);
    }

    function start() {
      if (!frame && loaded && visible && !document.hidden && !reducedMotion.matches && !disposed) {
        frame = requestAnimationFrame(draw);
      }
    }

    function onPointerMove(event) {
      const bounds = hero.getBoundingClientRect();
      target.x = (event.clientX - bounds.left) / bounds.width;
      target.y = 1 - (event.clientY - bounds.top) / bounds.height;
      target.active = 1;
    }

    function onPointerLeave() { target.active = 0; }
    function onVisibility() { if (document.hidden) stop(); else start(); }
    function onContextLost(event) {
      event.preventDefault();
      stop();
      loaded = false;
      art.classList.remove('has-fluid');
    }

    const sizeObserver = new ResizeObserver(resize);
    sizeObserver.observe(art);
    const viewportObserver = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) start(); else stop();
    });
    viewportObserver.observe(hero);
    hero.addEventListener('pointermove', onPointerMove, { passive: true });
    hero.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibility);
    canvas.addEventListener('webglcontextlost', onContextLost);

    image.onload = () => {
      if (disposed) return;
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.uniform2f(uniforms.imageSize, image.naturalWidth, image.naturalHeight);
      art.classList.add('has-fluid');
      resize();
      loaded = true;
      start();
    };
    image.src = 'assets/fluid-light.png';

    return () => {
      disposed = true;
      stop();
      sizeObserver.disconnect();
      viewportObserver.disconnect();
      hero.removeEventListener('pointermove', onPointerMove);
      hero.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      gl.deleteTexture(texture);
      gl.deleteBuffer(positions);
      gl.deleteProgram(program);
      art.classList.remove('has-fluid');
      canvas.remove();
    };
  }

  function mountReveals(root) {
    const elements = [...root.querySelectorAll('.post, .project-card, .work-feature, .work-details, .timeline-entry, .profile-grid, .profile-extra, .notes')];
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.remove('reveal-pending');
        entry.target.classList.add('reveal-entered');
        entry.target.addEventListener('animationend', () => {
          entry.target.classList.remove('reveal-entered');
        }, { once: true });
        observer.unobserve(entry.target);
      });
    }, { threshold: .08 });
    elements.forEach(element => {
      element.classList.add('reveal-pending');
      observer.observe(element);
    });
    return () => observer.disconnect();
  }

  function mount(root) {
    cleanup();
    cleanup = () => {};
    if (reducedMotion.matches || !window.IntersectionObserver || !window.ResizeObserver) return;
    const stopReveals = mountReveals(root);
    const hero = root.querySelector('.hero');
    const stopFluid = hero ? mountFluid(hero) : () => {};
    cleanup = () => {
      stopReveals();
      stopFluid();
      root.querySelectorAll('.reveal-pending, .reveal-entered').forEach(element => element.classList.remove('reveal-pending', 'reveal-entered'));
    };
  }

  reducedMotion.addEventListener('change', () => {
    const root = document.querySelector('#main');
    if (root) mount(root);
  });

  return { mount };
})();
