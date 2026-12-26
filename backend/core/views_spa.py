"""Serve the React single-page app.

Every non-API path falls through to ``index.html`` so client-side routes such as
/orders/12 or /admin/finance survive a browser refresh or a shared link.
"""
from django.conf import settings
from django.http import HttpResponse, HttpResponseNotFound


def spa_index(request, *args, **kwargs):
    index = settings.FRONTEND_DIST / 'index.html'
    try:
        html = index.read_text(encoding='utf-8')
    except OSError:
        return HttpResponse(
            '<h1>PrintHub frontend is not built</h1>'
            '<p>Run <code>cd frontend &amp;&amp; npm install &amp;&amp; npm run build</code>, '
            'or start the dev server with <code>npm run dev</code> (http://localhost:5173).</p>'
            '<p>The previous server-rendered site is still available under <a href="/classic/">/classic/</a>.</p>',
            status=503,
        )
    response = HttpResponse(html, content_type='text/html; charset=utf-8')
    response['Cache-Control'] = 'no-cache'   # hashed assets are cached forever, the shell never
    return response


def api_not_found(request, *args, **kwargs):
    from django.http import JsonResponse
    return JsonResponse({'detail': 'Not found.'}, status=404)


def health(request):
    return HttpResponse('ok', content_type='text/plain')
