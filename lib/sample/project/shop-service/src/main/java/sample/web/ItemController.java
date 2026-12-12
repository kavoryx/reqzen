package sample.web;

// Sample project for the Reqzen sample workspace. Every name here is invented and the code is only scanned, never run.
@RestController
@RequestMapping("/shop/v1/items")
public class ItemController {
  /** Lists items, newest first. Filter with category or page through the result. */
  @GetMapping
  public ItemPage list(@RequestParam(required = false) String category, @RequestParam(defaultValue = "0") int page) { return null; }

  /** Returns one item by id. */
  @GetMapping("/{itemId}")
  public ItemDto get(@PathVariable("itemId") String itemId) { return null; }

  /** Creates an item. */
  @PostMapping
  public ItemDto create(@RequestBody ItemCreate body) { return null; }

  /** Removes an item. */
  @DeleteMapping("/{itemId}")
  public void remove(@PathVariable("itemId") String itemId) { }
}
