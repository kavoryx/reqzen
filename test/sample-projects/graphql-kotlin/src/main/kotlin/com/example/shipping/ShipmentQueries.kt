package com.example.shipping

import com.expediagroup.graphql.server.operations.Mutation
import com.expediagroup.graphql.server.operations.Query
import org.springframework.stereotype.Component

@Component
class ShipmentQuery : Query {
    fun shipments(status: String?, limit: Int?): List<Shipment> = emptyList()

    fun shipment(id: String): Shipment? = null
}

@Component
class ShipmentMutation : Mutation {
    fun dispatchShipment(id: String): Shipment? = null
}

data class Shipment(val id: String, val status: String)
