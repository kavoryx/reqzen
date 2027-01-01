from flask import Flask, jsonify, request

app = Flask(__name__)


@app.route("/customers/v1/customers", methods=["GET"])
def list_customers():
    term = request.args.get("q")
    return jsonify([term] if term else [])


@app.route("/customers/v1/customers", methods=["POST"])
def create_customer():
    payload = request.get_json()
    return jsonify(payload), 201


@app.route("/customers/v1/customers/<customer_id>", methods=["GET"])
def get_customer(customer_id):
    return jsonify({"id": customer_id})


@app.route("/customers/v1/customers/<customer_id>", methods=["PUT"])
def update_customer(customer_id):
    payload = request.get_json()
    return jsonify(payload)


@app.route("/customers/v1/customers/<customer_id>", methods=["DELETE"])
def delete_customer(customer_id):
    return "", 204
