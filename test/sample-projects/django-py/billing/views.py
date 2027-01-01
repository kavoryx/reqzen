from django.http import JsonResponse
from django.views.decorators.http import require_http_methods, require_POST


@require_http_methods(["GET", "POST"])
def invoice_list(request):
    return JsonResponse([], safe=False)


@require_http_methods(["GET", "PUT", "DELETE"])
def invoice_detail(request, invoice_id):
    return JsonResponse({})


@require_POST
def invoice_pay(request, invoice_id):
    return JsonResponse({})
