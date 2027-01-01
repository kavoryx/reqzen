from django.urls import path

from . import views

urlpatterns = [
    path("billing/v1/invoices/", views.invoice_list),
    path("billing/v1/invoices/<str:invoice_id>/", views.invoice_detail),
    path("billing/v1/invoices/<str:invoice_id>/pay/", views.invoice_pay),
]
