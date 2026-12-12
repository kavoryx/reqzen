package sample.web;

@RestController
@RequestMapping("/shop/v1/items")
public class ItemController {
  @GetMapping
  public ItemPage list(@RequestParam(required = false) String category, @RequestParam(defaultValue = "0") int page) { return null; }

  @GetMapping("/{itemId}")
  public ItemDto get(@PathVariable("itemId") String itemId) { return null; }

  @PostMapping
  public ItemDto create(@RequestBody ItemCreate body) { return null; }

  @DeleteMapping("/{itemId}")
  public void remove(@PathVariable("itemId") String itemId) { }
}
