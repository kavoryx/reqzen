package com.example.orders;

import org.springframework.graphql.data.method.annotation.Argument;
import org.springframework.graphql.data.method.annotation.MutationMapping;
import org.springframework.graphql.data.method.annotation.QueryMapping;
import org.springframework.stereotype.Controller;

@Controller
public class OrderGraphqlController {

    @QueryMapping
    public Order order(@Argument String id) {
        return null;
    }

    @QueryMapping
    public java.util.List<Order> orders(@Argument Integer page) {
        return null;
    }

    @MutationMapping
    public Order cancelOrder(@Argument String id) {
        return null;
    }
}
