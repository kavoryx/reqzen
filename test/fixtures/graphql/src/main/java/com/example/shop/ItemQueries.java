package com.example.shop;

import com.netflix.graphql.dgs.DgsComponent;
import com.netflix.graphql.dgs.DgsQuery;
import com.netflix.graphql.dgs.InputArgument;
import org.springframework.security.access.prepost.PreAuthorize;

@DgsComponent
public class ItemQueries {

    @DgsQuery(field = "itemsByRegion")
    @PreAuthorize("@access.hasPermission('admin:read')")
    public Object itemsByRegion(@InputArgument @NonNull String region, @InputArgument Integer page, @InputArgument Integer size) {
        return null;
    }

    /**
     * Finds items in a category.
     *
     * <p>The region narrows the result and is mandatory for non-admin callers.
     * Use {@code includeArchived} on searchItems for archived items.
     *
     * @param categoryId the category
     */
    @PreAuthorize("@access.hasPermission('item:read')")
    @DgsQuery
    public Object itemsByCategory(@InputArgument("categoryId") @NonNull String categoryId, @InputArgument @NonNull String region) {
        return null;
    }

    @DgsQuery
    public Object searchItems(@InputArgument String text, @InputArgument Boolean includeArchived, @InputArgument Boolean includeDisabled) {
        return null;
    }

    @DgsQuery(field = DgsConstants.QUERY.Orders)
    @PreAuthorize("hasAuthority('order:read')")
    public Object orders(@InputArgument @Nullable String customerId) {
        return null;
    }

    @DgsQuery(field = DgsConstants.QUERY.Customers)
    @Deprecated
    @PreAuthorize("hasRole('customer:list')")
    public Object customers() { return null; }

    @DgsQuery
    @PreAuthorize("@access.hasComputedPermission()")
    public Object dynamicReport(@InputArgument String name) { return null; }

    @DgsQuery
    @Hidden
    @PreAuthorize("@access.hasPermission('audit:read')")
    public Object auditExport(@InputArgument String since) { return null; }

    // A string with annotation-looking text must not confuse the scanner: "@DgsQuery(field = \"fake\")"
    private String helper() { return "@DgsQuery"; }
}
