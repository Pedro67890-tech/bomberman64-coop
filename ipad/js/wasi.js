// wasi.js - o pouco que a biblioteca C pede ao sistema: relógio, sorteio e escrever no console.
export function wasi(memoria) {
  const v = () => new DataView(memoria().buffer);
  let linha = '';
  return {
    fd_write(fd, iovs, n, total) {
      const d = v(); let t = 0;
      for (let i = 0; i < n; i++) {
        const p = d.getUint32(iovs + i * 8, true), k = d.getUint32(iovs + i * 8 + 4, true);
        linha += new TextDecoder().decode(new Uint8Array(memoria().buffer, p, k)); t += k;
      }
      const l = linha.split('\n'); linha = l.pop();
      for (const x of l) console.log(x);
      d.setUint32(total, t, true);
      return 0;
    },
    clock_time_get(id, prec, p) { v().setBigUint64(p, BigInt(Math.round((id === 0 ? Date.now() : performance.now()) * 1e6)), true); return 0; },
    clock_res_get(id, p) { v().setBigUint64(p, 1000n, true); return 0; },
    random_get(p, n) { for (let i = 0; i < n; i += 65536) crypto.getRandomValues(new Uint8Array(memoria().buffer, p + i, Math.min(65536, n - i))); return 0; },
    environ_sizes_get(a, b) { v().setUint32(a, 0, true); v().setUint32(b, 0, true); return 0; },
    environ_get() { return 0; },
    args_sizes_get(a, b) { v().setUint32(a, 0, true); v().setUint32(b, 0, true); return 0; },
    args_get() { return 0; },
    proc_exit(c) { throw new Error('o motor parou (' + c + ')'); },
    fd_close() { return 8; }, fd_seek() { return 8; }, fd_read() { return 8; }, fd_fdstat_get() { return 8; }, fd_fdstat_set_flags() { return 8; },
    fd_prestat_get() { return 8; }, fd_prestat_dir_name() { return 8; }, path_open() { return 44; }, fd_filestat_get() { return 8; }, path_filestat_get() { return 44; },
    poll_oneoff() { return 52; }, sched_yield() { return 0; }, path_unlink_file() { return 44; }, path_remove_directory() { return 44; }, path_rename() { return 44; }, fd_pread() { return 8; }, fd_pwrite() { return 8; }, fd_readdir() { return 8; }, fd_sync() { return 0; },
  };
}
