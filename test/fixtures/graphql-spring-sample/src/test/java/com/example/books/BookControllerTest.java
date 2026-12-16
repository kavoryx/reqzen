package com.example.books;

import org.springframework.graphql.data.method.annotation.QueryMapping;

class BookControllerTest {
    @QueryMapping
    public Book fakeInTest() { return null; }
}
