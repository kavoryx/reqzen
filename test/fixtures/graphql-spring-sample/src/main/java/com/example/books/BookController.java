package com.example.books;

import org.springframework.graphql.data.method.annotation.Argument;
import org.springframework.graphql.data.method.annotation.MutationMapping;
import org.springframework.graphql.data.method.annotation.QueryMapping;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Controller;

@Controller
public class BookController {

    /** Finds one book by its id. */
    @PreAuthorize("hasAuthority('book:read')")
    @QueryMapping
    public Book book(@Argument String id) {
        return null;
    }

    @QueryMapping
    public BookPage books(@Argument Integer page, @Argument Integer size) {
        return null;
    }

    @PreAuthorize("hasAuthority('book:write')")
    @MutationMapping
    public Book addBook(@Argument NewBook input) {
        return null;
    }
}
