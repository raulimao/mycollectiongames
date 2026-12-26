const { test, expect } = require('@playwright/test')

test('Fluxo Inicial: O ecossistema Híbrido (Python + Vanilla JS) carrega sem erros críticos', async ({ page }) => {
    // Impede que erros severos no console do navegador passem despercebidos (registrado ANTES do goto)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))

    // Acessa a raiz local servida pelo server.py
    await page.goto('/')

    // Validação dura: A página não pode estar em branco e o DOM precisa estar responsivo
    await expect(page.locator('body')).toBeVisible()

    // Força espera do carregamento completo de rede
    await page.waitForLoadState('networkidle')

    expect(errors.length).toBe(0)
})
