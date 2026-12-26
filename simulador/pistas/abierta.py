#!/usr/bin/env python3
"""Trazada afuera-adentro-afuera: la de menor curvatura que entra en la pista (programación cuadrática, OSQP).

El buscador de LibreCorsa parte del centro y se queda muchas veces pegado adentro de la curva (rápido para su cálculo de
masa puntual, pero nadie maneja así). Ésta usa todo el ancho. Sale una lista con el lugar lateral de cada muestra (m, + =
derecha), que después prueba con la física `optimize-lines.ts --seed`.
uso: abierta.py <track_data.json> <salida.json> [margen al borde en m, 1.3]     (pip install osqp scipy numpy)
"""
import json, sys
import numpy as np, scipy.sparse as sp, osqp

def linea(d, margen=1.3):
    q = d['samples']; n = len(q)
    c = np.array([[x['p'][0], x['p'][2]] for x in q]); w = np.array([x['w'] for x in q])
    t = np.array([[x['t'][0], x['t'][2]] for x in q]); t /= np.linalg.norm(t, axis=1)[:, None]
    # El lado derecho sale de cómo está guardada la trazada vieja (r = p + ro · derecha), para no errar el signo
    R = np.stack([-t[:, 1], t[:, 0]], 1); ro = np.array([x['ro'] for x in q]); r = np.array([[x['r'][0], x['r'][2]] for x in q])
    if np.sum(((r - c) * R).sum(1) * ro) < 0: R = -R
    der = np.array([min(x['w'] / 2, x['wR']) if x.get('wR') else x['w'] / 2 for x in q]); izq = np.array([min(x['w'] / 2, x['wL']) if x.get('wL') else x['w'] / 2 for x in q])
    hi = np.maximum(der - margen, .1); lo = -np.maximum(izq - margen, .1)
    ds = d['metadata']['lengthMeters'] / n
    P = lambda k: sp.csr_matrix((np.ones(n), (np.arange(n), (np.arange(n) + k) % n)), (n, n))
    x = np.zeros(n)
    for _ in range(6):
        p = c + R * x[:, None]
        a = np.roll(p, 1, 0); b = np.roll(p, -1, 0)
        h = b - a; L = np.linalg.norm(h, axis=1); h /= L[:, None]; N = np.stack([-h[:, 1], h[:, 0]], 1)
        s1 = np.linalg.norm(p - a, axis=1); s2 = np.linalg.norm(b - p, axis=1)
        # κ ≈ N · (2/(s1+s2)) · ((b−p)/s2 − (p−a)/s1), lineal en x con N y s fijos
        k = 2 / (s1 + s2)
        al, be, ce = k / s1, -k * (1 / s1 + 1 / s2), k / s2
        dot = lambda j: (N * np.roll(R, -j, 0)).sum(1)
        A = sp.diags(al * dot(-1)) @ P(-1) + sp.diags(be * dot(0)) + sp.diags(ce * dot(1)) @ P(1)
        k0 = al * (N * np.roll(c, 1, 0)).sum(1) + be * (N * c).sum(1) + ce * (N * np.roll(c, -1, 0)).sum(1)
        D = (P(1) - sp.identity(n)) @ A; d0 = np.roll(k0, -1) - k0      # suavidad del volante
        g = 2.0
        H = 2 * (A.T @ A + g * D.T @ D) * 1e4 + sp.identity(n) * 1e-5; f = 2 * (A.T @ k0 + g * D.T @ d0) * 1e4
        m = osqp.OSQP(); m.setup(sp.csc_matrix(sp.triu(H)), f, sp.identity(n, format='csc'), lo, hi, verbose=False, eps_abs=1e-4, eps_rel=1e-4, max_iter=60000, polishing=False)
        y = np.clip(m.solve().x, lo, hi); fin = np.abs(y - x).max() < .03; x = y
        if fin: break
    return x

if __name__ == '__main__':
    d = json.load(open(sys.argv[1])); x = linea(d, float(sys.argv[3]) if len(sys.argv) > 3 else 1.3)
    json.dump([round(float(v), 3) for v in x], open(sys.argv[2], 'w'))
