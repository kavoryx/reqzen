package sample.web;

@RestController
@RequestMapping("/shop/v1/orders")
public class OrderController {
  /** Lists orders. Filter by status. */
  @GetMapping
  public OrderPage list(@RequestParam(required = false) String status, @RequestParam(defaultValue = "0") int page) { return null; }

  /** Returns one order by id. */
  @GetMapping("/{orderId}")
  public OrderDto get(@PathVariable("orderId") String orderId) { return null; }

  /** Places an order for an item. */
  @PostMapping
  public OrderDto create(@RequestBody OrderCreate body) { return null; }

  /** Cancels an open order. */
  @PostMapping("/{orderId}/cancel")
  public OrderDto cancel(@PathVariable("orderId") String orderId) { return null; }
}
