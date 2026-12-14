package com.example.shop;

@DgsComponent
public class OrderFetchers {

    @DgsData(parentType = DgsConstants.ORDER.TYPE_NAME, field = "customer")
    @PreAuthorize("@access.hasPermission('customer:read')")
    public Object customer(DataFetchingEnvironment env) { return null; }

    @PreAuthorize("hasAuthority('item:read')")
    @DgsData(parentType = "Order")
    public Object items(DataFetchingEnvironment env) { return null; }
}

@DgsDataLoader(name = "customers")
class CustomerLoader {
    public Object load(Object keys) { return null; }
}
