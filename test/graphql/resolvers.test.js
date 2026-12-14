const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { GRAPHQL_PRESETS, validate } = require('../../lib/graphql/rules');
const { scanResolvers } = require('../../lib/graphql/resolvers');

const root = path.join(__dirname, '..', 'fixtures', 'graphql');
const rulesOf = (id) => validate(GRAPHQL_PRESETS[id]).value.resolvers;
const dgs = rulesOf('graphql-dgs');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
const fixtureFiles = () => walk(path.join(root, 'src')).map((f) => ({ path: path.relative(root, f), text: fs.readFileSync(f, 'utf8') }));
const scan = (files = fixtureFiles(), rules = dgs) => scanResolvers(files, rules);
const op = (result, field) => result.operations.find((o) => o.field === field);

test('fixture: seven operations; the test class is skipped; no diagnostics', () => {
  const r = scan();
  assert.deepEqual(r.operations.map((o) => o.field).sort(), ['auditExport', 'customers', 'dynamicReport', 'itemsByCategory', 'itemsByRegion', 'orders', 'searchItems']);
  assert.ok(!r.operations.some((o) => o.field === 'fakeInTest'));
  assert.deepEqual(r.diagnostics, []);
  assert.ok(r.operations.every((o) => o.type === 'query'));
});

test('permission annotation below the operation annotation is found (orders)', () => {
  const o = op(scan(), 'orders');
  assert.deepEqual(o.permissions, ['order:read']);
  assert.deepEqual(o.annotations, ['DgsQuery', 'PreAuthorize']);
});

test('permission annotation above the operation annotation is found (itemsByCategory), with the Javadoc', () => {
  const o = op(scan(), 'itemsByCategory');
  assert.deepEqual(o.permissions, ['item:read']);
  assert.deepEqual(o.annotations, ['PreAuthorize', 'DgsQuery']);
  assert.match(o.javadoc, /Finds items in a category\./);
  assert.match(o.javadoc, /mandatory for non-admin callers/);
  assert.match(o.javadoc, /includeArchived/);
  assert.ok(!/@param/.test(o.javadoc));
  assert.equal(o.javadocSummary, 'Finds items in a category.');
});

test('field names: explicit argument, generated constant (lowerFirst), method name', () => {
  const r = scan();
  assert.equal(op(r, 'itemsByRegion').method, 'itemsByRegion');
  const orders = op(r, 'orders');
  assert.equal(orders.fieldFromConstant, true);
  assert.equal(orders.method, 'orders');
  assert.equal(op(r, 'customers').fieldFromConstant, true);
  assert.equal(op(r, 'searchItems').fieldFromConstant, false);
});

test('arguments: names, parameter names, nullability', () => {
  const r = scan();
  assert.deepEqual(op(r, 'itemsByRegion').args.map((a) => [a.name, a.required]), [['region', true], ['page', null], ['size', null]]);
  assert.deepEqual(op(r, 'itemsByCategory').args.map((a) => [a.name, a.parameter, a.required]), [['categoryId', 'categoryId', true], ['region', 'region', true]]);
  assert.deepEqual(op(r, 'orders').args.map((a) => [a.name, a.required]), [['customerId', false]]);
});

test('dynamic permission, visibility, deprecation, no permission', () => {
  const r = scan();
  const dynamic = op(r, 'dynamicReport');
  assert.equal(dynamic.dynamicPermission, true);
  assert.deepEqual(dynamic.permissions, []);
  assert.equal(op(r, 'auditExport').visibility, 'HIDDEN');
  assert.equal(op(r, 'customers').deprecated, true);
  assert.deepEqual(op(r, 'customers').permissions, ['customer:list']);
  const none = op(r, 'searchItems');
  assert.deepEqual(none.permissions, []);
  assert.equal(none.dynamicPermission, false);
});

test('source locations point at the operation annotation line', () => {
  const o = op(scan(), 'orders');
  const text = fs.readFileSync(path.join(root, o.source.file), 'utf8').split('\n');
  assert.match(text[o.source.line - 1], /@DgsQuery\(field = DgsConstants\.QUERY\.Orders\)/);
});

test('nested field fetchers with permissions, constants for the parent type, data loaders', () => {
  const r = scan();
  const customer = r.fieldFetchers.find((f) => f.field === 'customer');
  assert.equal(customer.parentType, 'Order');
  assert.equal(customer.parentTypeGuessed, true);
  assert.deepEqual(customer.permissions, ['customer:read']);
  const items = r.fieldFetchers.find((f) => f.method === 'items');
  assert.equal(items.field, 'items');
  assert.equal(items.parentType, 'Order');
  assert.deepEqual(items.permissions, ['item:read']);
  assert.deepEqual(r.dataLoaders.map((d) => d.className), ['CustomerLoader']);
});

test('unknown annotations are ignored; methods outside marked classes are ignored', () => {
  const r = scan([{ path: 'A.java', text: '@Service\nclass A {\n @DgsQuery public Object a() { return null; }\n}\n@DgsComponent class B { @Whatever @DgsQuery public Object b(@Weird String s) { return null; } }' }]);
  assert.deepEqual(r.operations.map((o) => o.field), ['b']);
  assert.deepEqual(r.operations[0].args, []);
});

test('unresolved constant falls back to the method name with a diagnostic', () => {
  const r = scan([{ path: 'A.java', text: '@DgsComponent class B {\n @DgsQuery(field = Other.QUERY.X) public Object b() { return null; }\n}' }]);
  assert.equal(r.operations[0].field, 'b');
  assert.match(r.diagnostics[0].message, /Could not resolve the constant Other\.QUERY\.X/);
});

test('Kotlin: annotations on fun, nullable types, fun-style methods', () => {
  const text = '@DgsComponent\nclass K {\n    @DgsQuery\n    @PreAuthorize("hasPermission(\'k:read\')")\n    fun things(@InputArgument name: String, @InputArgument limit: Int?): List<Thing> = emptyList()\n}';
  const r = scan([{ path: 'K.kt', text }]);
  assert.equal(r.operations[0].field, 'things');
  assert.deepEqual(r.operations[0].permissions, ['k:read']);
  assert.deepEqual(r.operations[0].args.map((a) => [a.name, a.required]), [['name', true], ['limit', false]]);
});

test('Spring for GraphQL: QueryMapping, MutationMapping, SchemaMapping, BatchMapping, Argument', () => {
  const text = `@Controller
class C {
  @QueryMapping
  public Object orders(@Argument String id) { return null; }
  @QueryMapping("itemList")
  public Object items() { return null; }
  @MutationMapping(name = "addItem")
  public Object add(@Argument("input") Object in) { return null; }
  @SchemaMapping(typeName = "Order", field = "total")
  public Object total() { return null; }
  @BatchMapping(typeName = "Order")
  public Object customer() { return null; }
}`;
  const r = scan([{ path: 'C.java', text }], rulesOf('graphql-spring'));
  assert.deepEqual(r.operations.map((o) => [o.type, o.field]), [['query', 'orders'], ['query', 'itemList'], ['mutation', 'addItem']]);
  assert.equal(r.operations[2].args[0].name, 'input');
  assert.deepEqual(r.fieldFetchers.map((f) => [f.parentType, f.field, f.batched]), [['Order', 'total', false], ['Order', 'customer', true]]);
});

test('NestJS: decorators with options objects and class-level type', () => {
  const text = `@Resolver(() => Order)
export class OrdersResolver {
  @Query(() => [Order], { name: 'orders' })
  @Roles('order:read')
  async findAll(@Args('status', { nullable: true }) status: string) { return []; }

  @ResolveField()
  async customer(@Parent() order: Order) { return null; }
}`;
  const r = scan([{ path: 'orders.resolver.ts', text }], rulesOf('graphql-nestjs'));
  assert.equal(r.operations[0].field, 'orders');
  assert.deepEqual(r.operations[0].permissions, ['order:read']);
  assert.equal(r.operations[0].args[0].name, 'status');
  assert.equal(r.fieldFetchers[0].parentType, 'Order');
  assert.equal(r.fieldFetchers[0].field, 'customer');
});

test('Kotlin marker interfaces are best effort', () => {
  const text = 'class Q : Query {\n  fun hello(name: String): String = name\n  private fun secret(): String = "x"\n}';
  const r = scan([{ path: 'Q.kt', text }], rulesOf('graphql-kotlin'));
  assert.deepEqual(r.operations.map((o) => [o.field, o.confidence]), [['hello', 'best-effort']]);
});

test('syntax noise and odd input never throw', () => {
  const noise = ['@', '@@@', '@DgsComponent class {', '@DgsComponent class A { @DgsQuery', '@DgsComponent class A { @DgsQuery(', '@DgsComponent class A { @DgsQuery( public', '"""', '/* unterminated', '@DgsComponent class A { @DgsQuery public Object a(@InputArgument', '\u0000\u0001'];
  for (const text of noise) assert.doesNotThrow(() => scan([{ path: 'N.java', text }]), text);
  assert.doesNotThrow(() => scanResolvers(null, dgs));
  assert.doesNotThrow(() => scanResolvers([null, {}, { path: 5 }], null));
  assert.deepEqual(scanResolvers([{ path: 'A.java', text: '' }], null).operations, []);
});

test('files over the size limit and files with other extensions are skipped', () => {
  const big = { path: 'Big.java', text: `@DgsComponent class A {}${' '.repeat(600 * 1024)}` };
  const r = scan([big, { path: 'x.txt', text: '@DgsComponent class A { @DgsQuery public Object a() {} }' }]);
  assert.equal(r.operations.length, 0);
  assert.match(r.diagnostics[0].message, /too large/);
});

test('speed: 300 resolver methods scan quickly', () => {
  const methods = Array.from({ length: 300 }, (_, i) => `@DgsQuery @PreAuthorize("hasAuthority('p:${i}')") public Object q${i}(@InputArgument String a) { return null; }`).join('\n');
  const start = Date.now();
  const r = scan([{ path: 'Big.java', text: `@DgsComponent class A {\n${methods}\n}` }]);
  assert.equal(r.operations.length, 300);
  assert.ok(Date.now() - start < 2000);
});
