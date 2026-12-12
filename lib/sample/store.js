'use strict';
// In-memory data for the sample server (step S41). Fresh seed data each time the sample starts; nothing is written to disk.
const seed = require('./seed.json');

const PAGE = 5;
const MAX_ITEMS = 200;
const MAX_ORDERS = 200;

function createStore() {
  const items = seed.items.map((i) => ({ ...i }));
  const orders = seed.orders.map((o) => ({ ...o }));
  let nextItem = items.length + 1;
  let nextOrder = orders.length + 1;
  const pageOf = (list, page, size) => {
    const p = Number.isInteger(page) && page >= 0 ? page : 0;
    const s = Number.isInteger(size) && size > 0 && size <= 50 ? size : PAGE;
    return { slice: list.slice(p * s, p * s + s), page: p, total: list.length };
  };
  return {
    items,
    orders,
    listItems({ category, page, size } = {}) {
      const filtered = category ? items.filter((i) => i.category === category) : items;
      const r = pageOf(filtered, page, size);
      return { items: r.slice, page: r.page, total: r.total };
    },
    listOrders({ status, page, size } = {}) {
      const filtered = status ? orders.filter((o) => o.status === status) : orders;
      const r = pageOf(filtered, page, size);
      return { orders: r.slice, page: r.page, total: r.total };
    },
    createItem({ name, category, price }) {
      if (typeof name !== 'string' || !name.trim() || name.length > 80) return { error: 'name is required and must be at most 80 characters.' };
      if (category !== undefined && (typeof category !== 'string' || category.length > 40)) return { error: 'category must be a string of at most 40 characters.' };
      if (price !== undefined && (typeof price !== 'number' || !Number.isFinite(price) || price < 0)) return { error: 'price must be a number that is not negative.' };
      if (items.length >= MAX_ITEMS) return { error: 'The sample is full. Delete an item first.' };
      const item = { id: `item-${nextItem++}`, name: name.trim(), category: category || 'other', price: price === undefined ? 0 : price };
      items.push(item);
      return { item };
    },
    deleteItem(id) {
      const index = items.findIndex((i) => i.id === id);
      if (index < 0) return { notFound: true };
      items.splice(index, 1);
      return { ok: true };
    },
    createOrder({ itemId, quantity }) {
      if (typeof itemId !== 'string' || !itemId) return { error: 'itemId is required.' };
      const q = quantity === undefined ? 1 : quantity;
      if (!Number.isInteger(q) || q < 1 || q > 99) return { error: 'quantity must be a whole number from 1 to 99.' };
      if (!items.some((i) => i.id === itemId)) return { error: `Item ${itemId.slice(0, 40)} was not found.`, notFound: true };
      if (orders.length >= MAX_ORDERS) return { error: 'The sample is full. Cancel an order first.' };
      const order = { id: `order-${nextOrder++}`, itemId, quantity: q, status: 'OPEN' };
      orders.push(order);
      return { order };
    },
    cancelOrder(id) {
      const order = orders.find((o) => o.id === id);
      if (!order) return { error: `Order ${String(id).slice(0, 40)} was not found.`, notFound: true };
      if (order.status !== 'OPEN') return { error: `Order ${order.id} is ${order.status} and cannot be cancelled.`, conflict: true };
      order.status = 'CANCELLED';
      return { order };
    },
  };
}

module.exports = { createStore, PAGE };
