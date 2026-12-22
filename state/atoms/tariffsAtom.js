import { collectionAtom } from '../queryCollectionBridge'

const tariffsAtom = collectionAtom('tariffs', { retainWhileMounted: true })

export default tariffsAtom