// jsdom has <dialog> but not its methods. This is just enough of them for the tests.
HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
HTMLDialogElement.prototype.close = function () {
  if (!this.open) return
  this.open = false
  setTimeout(() => this.dispatchEvent(new Event('close')))
}

// jsdom does not lay out the page, so it has nothing to scroll.
Element.prototype.scrollIntoView = () => undefined
