export const traceCatalogOrigin = 'http://127.0.0.1:53482';

const parameters = new URLSearchParams(window.location.search);
const requested = parameters.get('ats-diagnostics') === '1';
const remote = window.location.origin === (import.meta.env.VITE_ATS_TRACE_PREVIEW_ORIGIN ?? 'https://recruitment.zhiyuanwangluo.online');
const embedded = window.parent !== window;
export const localTracePreview = requested && ['127.0.0.1', 'localhost'].includes(window.location.hostname);
export const embeddedTracePreview = requested && remote && embedded && Boolean(document.referrer)
  && new URL(document.referrer).origin === traceCatalogOrigin;
export const tracePreviewConnect = requested && remote && !embedded
  && parameters.get('ats-preview-connect') === '1';
