package com.example.orders;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/orders")
public class OrderRestController {

    @GetMapping("/{orderId}")
    public Order get(@PathVariable String orderId) {
        return null;
    }

    @PostMapping("/{orderId}/refund")
    public Order refund(@PathVariable String orderId) {
        return null;
    }
}
