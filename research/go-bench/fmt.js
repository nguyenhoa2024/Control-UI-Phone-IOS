let s = '';
process.stdin.on('data', d => s += d).on('end', () => {
  try {
    const j = JSON.parse(s);
    console.log('  ' + j.fetch_per_s.toFixed(1).padStart(6) + ' anh/giay · '
      + j.mb_per_s.toFixed(2).padStart(5) + ' MB/giay · tre giua ' + String(j.p50_ms).padStart(4) + 'ms'
      + ' · 90% ' + String(j.p90_ms).padStart(4) + 'ms · RAM dinh ' + String(j.max_rss_mb).padStart(3) + ' MB · hut ' + j.failed);
  } catch (e) { console.log('  (khong doc duoc ket qua: ' + s.slice(0, 120) + ')'); }
});
