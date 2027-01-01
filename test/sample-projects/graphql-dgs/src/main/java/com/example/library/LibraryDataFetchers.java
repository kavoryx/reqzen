package com.example.library;

import com.netflix.graphql.dgs.DgsComponent;
import com.netflix.graphql.dgs.DgsMutation;
import com.netflix.graphql.dgs.DgsQuery;
import com.netflix.graphql.dgs.InputArgument;
import org.springframework.security.access.prepost.PreAuthorize;

@DgsComponent
public class LibraryDataFetchers {

    @DgsQuery
    public java.util.List<Book> books(@InputArgument String author, @InputArgument Integer first) {
        return null;
    }

    @PreAuthorize("hasAuthority('book:read')")
    @DgsQuery
    public Book book(@InputArgument String id) {
        return null;
    }

    @PreAuthorize("hasAuthority('book:write')")
    @DgsMutation
    public Book addBook(@InputArgument NewBook input) {
        return null;
    }

    @PreAuthorize("hasAuthority('book:write')")
    @DgsMutation
    public Boolean removeBook(@InputArgument String id) {
        return true;
    }
}
