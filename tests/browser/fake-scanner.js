// Stands in for the worker that reads scanned pages: the same messages (see src/lib/scan/scan-protocol.ts),
// with the same two lines for every page that isn't blank, so the tests don't download the models.
let pages = 0;
/** Whether a picture has no ink: every pixel white or see-through. */
const isBlank = (image) => {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, image.width, image.height);
  for (let i = 0; i < data.length; i += 4)
    if (data[i + 3] && Math.min(data[i], data[i + 1], data[i + 2]) < 250) return false;
  return true;
};
self.onmessage = ({ data: msg }) => {
  if (msg.type === 'load') return self.postMessage({ type: 'ready' });
  if (isBlank(msg.image)) return self.postMessage({ type: 'page', id: msg.id, lines: [] });
  pages++;
  const line = (text, y) => ({ text, x0: 100, x1: 100 + text.length * 20, y0: y, y1: y + 40 });
  const { width, height } = msg.image;
  self.postMessage({
    type: 'page',
    id: msg.id,
    lines: [line(`Scanned page ${pages}.`, 200), line(`It is ${width} by ${height}.`, 500)],
  });
};
