import type { NativePortrait } from './types';

const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 mark;
uniform vec2 page;
uniform vec2 atlasSize;
out vec2 uv;
void main(){
  vec2 corner=vec2(float(gl_VertexID&1),float(gl_VertexID>>1));
  vec2 pixel=mark.xy-vec2(2.0,1.0)+corner*vec2(32.0,24.0);
  gl_Position=vec4(pixel/page*vec2(2.0,-2.0)+vec2(-1.0,1.0),0.0,1.0);
  vec2 tile=vec2(mod(mark.z,16.0),floor(mark.z/16.0));
  uv=(tile*vec2(32.0,24.0)+corner*vec2(32.0,24.0))/atlasSize;
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D atlas;
in vec2 uv;
out vec4 color;
void main(){float ink=texture(atlas,uv).a;color=vec4(vec3(0.06),ink);}`;

/** One authoritative text record -> native atlas instances. Compiling the photo
 * is a source/control change; displaying the text does not reselect glyphs. */
export function createPortraitGpu(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw Error('The native text shader needs WebGL 2.');
  const shaders: WebGLShader[] = [];
  function shader(type: number, source: string) { const s = gl!.createShader(type)!; gl!.shaderSource(s, source); gl!.compileShader(s); if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) throw Error(gl!.getShaderInfoLog(s) ?? 'Shader compilation failed'); shaders.push(s); return s; }
  const program = gl.createProgram()!; gl.attachShader(program, shader(gl.VERTEX_SHADER, vertex)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment)); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program) ?? 'Shader linking failed');
  const buffer = gl.createBuffer()!, vao = gl.createVertexArray()!, texture = gl.createTexture()!;
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.vertexAttribDivisor(0, 1);
  return {
    render(drawing: NativePortrait) {
      const alphabet = [...new Set(drawing.glyphs.map(g => g.text))], lookup = new Map(alphabet.map((c, i) => [c, i]));
      const atlas = document.createElement('canvas'); atlas.width = 512; atlas.height = Math.max(24, Math.ceil(alphabet.length / 16) * 24);
      const ctx = atlas.getContext('2d')!; ctx.font = '16px Saitamaar'; ctx.textBaseline = 'top'; ctx.fillStyle = '#111';
      alphabet.forEach((c, i) => ctx.fillText(c, i % 16 * 32 + 2, Math.floor(i / 16) * 24 + 2));
      canvas.width = drawing.width; canvas.height = drawing.height; gl.viewport(0, 0, canvas.width, canvas.height); gl.useProgram(program); gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(drawing.glyphs.flatMap(g => [g.x, g.row * 17, lookup.get(g.text)!])), gl.STATIC_DRAW);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, texture); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(gl.getUniformLocation(program, 'atlas'), 0); gl.uniform2f(gl.getUniformLocation(program, 'atlasSize'), atlas.width, atlas.height); gl.uniform2f(gl.getUniformLocation(program, 'page'), canvas.width, canvas.height);
      gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, drawing.glyphs.length);
      if (gl.getError() !== gl.NO_ERROR) throw Error('The native text shader could not publish this frame.');
    },
    dispose() { gl.deleteBuffer(buffer); gl.deleteTexture(texture); gl.deleteVertexArray(vao); gl.deleteProgram(program); shaders.forEach(s => gl.deleteShader(s)); },
  };
}
