import { queryValueAtom } from '../queryCollectionBridge'

const loggedUserAtom = queryValueAtom(['loggedUser'], null, { retainWhileMounted: true })

export default loggedUserAtom
