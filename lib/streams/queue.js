// A small async queue: producers push events, one consumer reads them with for-await. end() finishes it; fail() ends it with an error.
class AsyncQueue {
  constructor() { this.items = []; this.waiting = null; this.done = false; this.error = null; }

  push(item) {
    if (this.done) return;
    if (this.waiting) { const { resolve } = this.waiting; this.waiting = null; resolve({ value: item, done: false }); } else this.items.push(item);
  }

  end() { this.finish(null); }
  fail(error) { this.finish(error || new Error('The stream failed.')); }

  finish(error) {
    if (this.done) return;
    this.done = true;
    this.error = error;
    if (this.waiting) {
      const { resolve, reject } = this.waiting; this.waiting = null;
      if (error) reject(error); else resolve({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
        if (this.done) return this.error ? Promise.reject(this.error) : Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve, reject) => { this.waiting = { resolve, reject }; });
      },
      return: () => { this.finish(null); return Promise.resolve({ value: undefined, done: true }); },
    };
  }
}

module.exports = { AsyncQueue };
