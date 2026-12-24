"""START → decide → inspect → decide … → END. There is no write node."""

from langgraph.graph import END, START, StateGraph

from .nodes import Nodes, route
from .state import LoopState


def build_loop(nodes: Nodes) -> StateGraph[LoopState, None, LoopState, LoopState]:
    graph = StateGraph(LoopState)
    graph.add_node("decide", nodes.decide)
    graph.add_node("inspect", nodes.inspect)
    graph.add_edge(START, "decide")
    graph.add_conditional_edges("decide", route, {"inspect": "inspect", "finish": END})
    graph.add_edge("inspect", "decide")
    return graph
