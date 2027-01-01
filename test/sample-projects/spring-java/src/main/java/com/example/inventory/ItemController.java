package com.example.inventory;

import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/inventory/v1/items")
public class ItemController {

    /** Lists items, one page at a time. */
    @GetMapping
    public ItemPage list(@RequestParam(required = false) String category,
                         @RequestParam(defaultValue = "0") int page,
                         @RequestParam(defaultValue = "20") int size) {
        return null;
    }

    /** Finds one item by its id. */
    @GetMapping("/{itemId}")
    public Item get(@PathVariable("itemId") String itemId,
                    @RequestHeader(value = "X-Request-Id", required = false) String requestId) {
        return null;
    }

    /** Creates an item. */
    @PostMapping
    public Item create(@RequestBody ItemCreate body) {
        return null;
    }

    /** Replaces an item. */
    @PutMapping("/{itemId}")
    public Item replace(@PathVariable("itemId") String itemId, @RequestBody ItemCreate body) {
        return null;
    }

    /** Deletes an item. */
    @DeleteMapping("/{itemId}")
    public void remove(@PathVariable("itemId") String itemId) {
    }
}
