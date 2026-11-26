// Build the single-file 3D viewer: compress the packed meshes, bundle three.js with the viewer code, inline both.
//
// Usage: node build_viewer.mjs <node_modules dir> <data dir> <viewer src dir> <out.html>
//   <node_modules dir>  holds three, meshoptimizer and esbuild (kept outside the project)
//   <data dir>          output of pack_viewer_data.py (.pos .nrm .idx per part, .pts .brk per wire, meta.json) and of
//                       field_maps_for_viewer.py (fields.json: efficiency, linearity) and field_volume_for_viewer.py
//                       (vol_<a>.f16, volume.json); both optional
//   <viewer src dir>    main.js and template.html (the event logo and the Gradient Coils
//                       theme tile are taken from ../assets/nerdfest_logo.jpg and gradient_tile.jpg, photos and
//                       clips from ../media/)
// Meshes: vertex cache / fetch order, meshopt vertex and index codecs, then gzip over everything, then base64.
// Wire centre lines: quantised to the same 16-bit box as the parts and sent through the vertex codec (it stores
// differences between neighbours, which suits a densely sampled line).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [nmArg, dataDir, srcDir, out] = process.argv.slice(2);
const nm = path.resolve(nmArg);                            // dynamic import needs an absolute path, not a bare name
const { MeshoptEncoder } = await import(path.join(nm, 'meshoptimizer/meshopt_encoder.module.js'));
const esbuild = (await import(path.join(nm, 'esbuild/lib/main.js'))).default;
await MeshoptEncoder.ready;

const meta = JSON.parse(fs.readFileSync(path.join(dataDir, 'meta.json'), 'utf8'));
const read = (name) => fs.readFileSync(path.join(dataDir, name));
const blocks = [];
const header = { meta, parts: {}, wires: {} };
let offset = 0;
function add(name, u8) {
  blocks.push(Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength));
  const entry = [offset, u8.byteLength];
  offset += u8.byteLength;
  return entry;
}

for (const key of Object.keys(meta.parts)) {
  const pos = new Uint8Array(read(`${key}.pos`));
  const nrm = new Uint8Array(read(`${key}.nrm`));
  const idxBuf = read(`${key}.idx`);
  const idx = new Uint32Array(idxBuf.buffer.slice(idxBuf.byteOffset, idxBuf.byteOffset + idxBuf.byteLength));
  const nv = pos.byteLength / 8;
  const [remap, unique] = MeshoptEncoder.reorderMesh(idx, true, false);
  const pos2 = new Uint8Array(unique * 8), nrm2 = new Uint8Array(unique * 4);
  for (let i = 0; i < nv; i++) {
    const r = remap[i];
    if (r === 0xffffffff) continue;
    pos2.set(pos.subarray(i * 8, i * 8 + 8), r * 8);
    nrm2.set(nrm.subarray(i * 4, i * 4 + 4), r * 4);
  }
  header.parts[key] = {
    ...meta.parts[key], vertices: unique, triangles: idx.length / 3,
    pos: add(`${key}.pos`, MeshoptEncoder.encodeVertexBuffer(pos2, unique, 8)),
    nrm: add(`${key}.nrm`, MeshoptEncoder.encodeVertexBuffer(nrm2, unique, 4)),
    idx: add(`${key}.idx`, MeshoptEncoder.encodeIndexBuffer(new Uint8Array(idx.buffer), idx.length, 4)),
  };
  console.log(key, unique, 'vertices', idx.length / 3, 'triangles');
}
for (const a of Object.keys(meta.wires)) {
  const b = read(`wire_${a}.pts`);
  const f = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const n = f.length / 3;
  const q = new Uint16Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) q[i * 4 + k] = Math.round((f[i * 3 + k] - meta.box_min[k]) / meta.scale);
  }
  const brk = new Uint8Array(read(`wire_${a}.brk`));
  header.wires[a] = {
    ...meta.wires[a], points: n,
    pts: add(`wire_${a}.pts`, MeshoptEncoder.encodeVertexBuffer(new Uint8Array(q.buffer), n, 8)),
    brk: add(`wire_${a}.brk`, brk),
  };
}
const fieldsPath = path.join(dataDir, 'fields.json');
if (fs.existsSync(fieldsPath)) {
  const fm = JSON.parse(fs.readFileSync(fieldsPath, 'utf8'));
  header.fields = { ...fm, coils: {} };
  for (const a of Object.keys(fm.coils)) header.fields.coils[a] = { ...fm.coils[a] };
}
const volPath = path.join(dataDir, 'volume.json');
if (fs.existsSync(volPath)) {
  const vm = JSON.parse(fs.readFileSync(volPath, 'utf8'));
  header.volume = { ...vm, coils: {} };
  for (const a of Object.keys(vm.coils)) header.volume.coils[a] = { ...vm.coils[a], data: add(`vol_${a}.f16`, new Uint8Array(read(`vol_${a}.f16`))) };
  if (header.fields) for (const a of Object.keys(header.fields.coils)) delete header.fields.coils[a].data;   // planes come from the volume
}
const sweepPath = path.join(dataDir, 'sweep.json');
if (fs.existsSync(sweepPath)) {
  const sw = JSON.parse(fs.readFileSync(sweepPath, 'utf8'));
  for (const n of Object.keys(sw.patterns)) sw.patterns[n].data = add(`sweep_${n}.u16`, new Uint8Array(read(`sweep_${n}.u16`)));
  header.sweep = sw;
}
const head = Buffer.from(JSON.stringify(header), 'utf8');
const len = Buffer.alloc(4);
len.writeUInt32LE(head.length);
const raw = Buffer.concat([len, head, ...blocks]);
const gz = zlib.gzipSync(raw, { level: 9 });
console.log(`payload: ${(raw.length / 1e6).toFixed(2)} MB encoded, ${(gz.length / 1e6).toFixed(2)} MB gzip, ` +
            `${(gz.length * 4 / 3 / 1e6).toFixed(2)} MB base64`);

const js = await esbuild.build({
  entryPoints: [path.join(srcDir, 'main.js')], bundle: true, minify: true, format: 'iife', write: false,
  nodePaths: [nm], target: 'es2020', legalComments: 'none', logLevel: 'warning',
});
const code = js.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
console.log(`script: ${(code.length / 1e6).toFixed(2)} MB`);
const page = fs.readFileSync(path.join(srcDir, 'template.html'), 'utf8')
  .replace('/*@SCRIPT@*/', () => code)
  .replace('@PAYLOAD@', () => gz.toString('base64'))
  .replace('@MEDIA@', () => {                           // photos and clips, one script tag each (base64)
    const dir = path.join(srcDir, '..', 'media');
    if (!fs.existsSync(dir)) return '';
    const mime = { '.jpg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4' };
    return fs.readdirSync(dir).filter((f) => mime[path.extname(f)]).map((f) =>
      `<script type="application/octet-stream" id="media_${f.replace(/\W/g, '_')}" data-file="${f}" data-mime="${mime[path.extname(f)]}">`
      + `${fs.readFileSync(path.join(dir, f)).toString('base64')}</script>`).join('\n');
  })
  .replace('@TILE@', () => {
    const tile = path.join(srcDir, '..', 'assets', 'gradient_tile.jpg');
    return fs.existsSync(tile) ? `data:image/jpeg;base64,${fs.readFileSync(tile).toString('base64')}` : '';
  })
  .replace('@LOGO@', () => {
    const logo = path.join(srcDir, '..', 'assets', 'nerdfest_logo.jpg');
    return fs.existsSync(logo) ? `data:image/jpeg;base64,${fs.readFileSync(logo).toString('base64')}` : '';
  })
  .replace('@CGLOGO@', () => {                               // pyCoilGen's logo (github.com/kev-m/pyCoilGen, docs/source/figures)
    const logo = path.join(srcDir, '..', 'assets', 'coilgen_logo.png');
    return fs.existsSync(logo) ? `data:image/png;base64,${fs.readFileSync(logo).toString('base64')}` : '';
  });
fs.writeFileSync(out, page);
console.log(`wrote ${out}: ${(page.length / 1e6).toFixed(2)} MB`);
