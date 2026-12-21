/** Test double for `XMLHttpRequest`: each test decides how a request ends. */
export class FakeXhr {
  static sent: FakeXhr[] = [];

  method = '';
  url = '';
  body = new Blob();
  status = 0;
  aborted = false;
  upload: { onprogress?: (event: { loaded: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  onloadend?: () => void;

  /** Replaces the global; `vi.unstubAllGlobals()` puts it back. */
  static install() {
    FakeXhr.sent = [];
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
  }

  open(method: string, url: string) {
    Object.assign(this, { method, url });
  }

  send(body: Blob) {
    this.body = body;
    FakeXhr.sent.push(this);
  }

  progress(loaded: number) {
    this.upload.onprogress?.({ loaded });
  }

  respond(status: number) {
    this.status = status;
    this.onload?.();
    this.onloadend?.();
  }

  fail() {
    this.onerror?.();
    this.onloadend?.();
  }

  abort() {
    this.aborted = true;
    this.onabort?.();
    this.onloadend?.();
  }
}
