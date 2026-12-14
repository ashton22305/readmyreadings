// Stands in for the worker that reads scanned pages: the same messages (see src/lib/scan/scan-protocol.ts),
// with the same two lines for every page, so the tests don't download the models.
let pages = 0;
self.onmessage = ({ data: msg }) => {
  if (msg.type === 'load') return self.postMessage({ type: 'ready' });
  pages++;
  const line = (text, y) => ({ text, x0: 100, x1: 100 + text.length * 20, y0: y, y1: y + 40 });
  const { width, height } = msg.image;
  self.postMessage({ type: 'page', id: msg.id, lines: [line(`Scanned page ${pages}.`, 200), line(`It is ${width} by ${height}.`, 500)] });
};
