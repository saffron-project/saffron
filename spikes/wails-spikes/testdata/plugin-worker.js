export const workerMarker = true;
onmessage = event => {
  postMessage({ok: event.data === 'ping' && workerMarker});
};
