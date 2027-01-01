from fastapi import FastAPI, APIRouter
from pydantic import BaseModel

app = FastAPI(title="catalog-service")
router = APIRouter(prefix="/catalog/v1/products")


class ProductIn(BaseModel):
    name: str
    price: float


@router.get("/")
def list_products(category: str = None, page: int = 0, size: int = 20):
    return []


@router.get("/{product_id}")
def get_product(product_id: str):
    return {}


@router.post("/")
def create_product(body: ProductIn):
    return {}


@router.put("/{product_id}")
def update_product(product_id: str, body: ProductIn):
    return {}


@router.delete("/{product_id}")
def delete_product(product_id: str):
    return {}


app.include_router(router)
