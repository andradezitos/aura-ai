async function configurePanel() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
  } catch (error) {
    console.warn('Aura: não foi possível configurar o ícone do painel.', error)
  }
}

chrome.runtime.onInstalled.addListener(configurePanel)
chrome.runtime.onStartup.addListener(configurePanel)
