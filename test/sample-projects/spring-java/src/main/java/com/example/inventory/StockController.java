package com.example.inventory;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(Paths.STOCK)
public class StockController {

    /** Stock level of one item in one warehouse. */
    @GetMapping("/{warehouseId}/{itemId}")
    public StockLevel level(@PathVariable String warehouseId, @PathVariable String itemId) {
        return null;
    }
}
