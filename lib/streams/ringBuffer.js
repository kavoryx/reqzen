// Keeps the newest N stream events. Older ones are dropped and counted, so a long stream cannot use up memory.
const DEFAULT_CAPACITY = 10000;
const MAX_CAPACITY = 100000;

class RingBuffer {
  constructor(capacity = DEFAULT_CAPACITY) {
    const n = Number.isFinite(capacity) ? Math.floor(capacity) : DEFAULT_CAPACITY;
    this.capacity = Math.min(MAX_CAPACITY, Math.max(1, n));
    this.items = [];
    this.nextSeq = 1;
    this.dropped = 0;
  }

  /** Adds an event and gives it the next sequence number. */
  push(event) {
    const item = { ...event, seq: this.nextSeq };
    this.nextSeq += 1;
    this.items.push(item);
    if (this.items.length > this.capacity) {
      this.items.shift();
      this.dropped += 1;
    }
    return item;
  }

  get size() { return this.items.length; }

  /** Events newer than `since` (a sequence number), at most `limit` of them, oldest first. `missed` counts the ones that were dropped before they could be read. */
  since(since = 0, limit = 500) {
    const first = this.items.length ? this.items[0].seq : this.nextSeq;
    const missed = since + 1 < first ? first - since - 1 : 0;
    const start = this.items.findIndex((item) => item.seq > since);
    const page = start === -1 ? [] : this.items.slice(start, start + Math.max(1, limit));
    return { events: page, missed, last: page.length ? page[page.length - 1].seq : since, total: this.nextSeq - 1, dropped: this.dropped };
  }

  toArray() { return this.items.slice(); }
}

module.exports = { RingBuffer, DEFAULT_CAPACITY, MAX_CAPACITY };
