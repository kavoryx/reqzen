from fastapi import FastAPI, APIRouter
app = FastAPI()
router = APIRouter(prefix="/billing/v1/invoices")

@router.get("/{invoice_id}")
def get_invoice(invoice_id: int): pass

@router.post("/")
def create_invoice(): pass
