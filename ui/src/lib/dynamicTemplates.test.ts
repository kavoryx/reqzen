import assert from 'node:assert/strict';
import { test } from 'node:test';
import { restoreTemplates } from './dynamicTemplates.ts';

test('an encoded dynamic or captured template is made readable again', () => {
  assert.equal(restoreTemplates('http://h/items/%7B%7B%24capture.itemId%7D%7D'), 'http://h/items/{{$capture.itemId}}');
  assert.equal(restoreTemplates('http://h/x?r=%7B%7B%24randomInt%281%2C10%29%7D%7D&s=1'), 'http://h/x?r={{$randomInt(1,10)}}&s=1');
  assert.equal(restoreTemplates('http://h/x?r=%7B%7B+%24uuid+%7D%7D'), 'http://h/x?r={{ $uuid }}');
});

test('ordinary encoded text and ordinary {{name}} variables are left alone', () => {
  assert.equal(restoreTemplates('http://h/a%20b?q=%7B%7Bname%7D%7D'), 'http://h/a%20b?q=%7B%7Bname%7D%7D');
  assert.equal(restoreTemplates('http://h/plain'), 'http://h/plain');
});
