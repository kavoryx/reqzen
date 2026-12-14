package sample.graphql;

@DgsComponent
public class ShopFetchers {
    @PreAuthorize("hasAuthority('shop:read')")
    @DgsQuery
    public Object items(@InputArgument String category, @InputArgument Integer page, @InputArgument Integer size) { return null; }

    @PreAuthorize("hasAuthority('shop:read')")
    @DgsQuery
    public Object item(@InputArgument @NonNull String id) { return null; }

    @PreAuthorize("hasAuthority('shop:read')")
    @DgsQuery
    public Object orders(@InputArgument String status, @InputArgument Integer page, @InputArgument Integer size) { return null; }

    @PreAuthorize("hasAuthority('shop:read')")
    @DgsQuery
    public Object order(@InputArgument @NonNull String id) { return null; }

    @PreAuthorize("hasAuthority('shop:write')")
    @DgsMutation
    public Object createOrder(@InputArgument @NonNull Object input) { return null; }

    @PreAuthorize("hasAuthority('shop:write')")
    @DgsMutation
    public Object cancelOrder(@InputArgument @NonNull String id) { return null; }
}
