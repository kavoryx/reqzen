package com.example.reviews;

import org.springframework.graphql.data.method.annotation.Argument;
import org.springframework.graphql.data.method.annotation.MutationMapping;
import org.springframework.graphql.data.method.annotation.QueryMapping;
import org.springframework.stereotype.Controller;

@Controller
public class ReviewController {

    @QueryMapping
    public java.util.List<Review> reviews(@Argument String productId, @Argument Integer limit) {
        return null;
    }

    @QueryMapping
    public Review review(@Argument String id) {
        return null;
    }

    @MutationMapping
    public Review addReview(@Argument NewReview input) {
        return null;
    }
}
