from pulse import lab
from pulse.agent.core import AgentContext, run_agent
from pulse.llm import GeminiLLM, ToolCall
from pulse.mock_llm import MockLLM


def _answer(db_path, q, **kw):
    evs = list(run_agent(q, MockLLM(), AgentContext(db_path), **kw))
    return evs, next(e["text"] for e in evs if e["type"] == "answer")


def test_agent_uses_tools_and_streams_trace(db_path):
    evs, ans = _answer(db_path, "Чому в жовтні я витратив більше, ніж у вересні?")
    kinds = [e["type"] for e in evs]
    assert kinds[0] == "start" and kinds[-1] == "done"
    assert "tool_call" in kinds and "chart" in kinds
    assert "жовтні" in ans


def test_offline_evals_and_shield(db_path, tmp_path):
    report = None
    for ev in lab.run_evals(lambda naive: MockLLM(naive=naive), db_path, tmp_path):
        if ev["type"] == "report":
            report = ev["report"]
    assert report["accuracy"]["passed"] == report["accuracy"]["total"]
    assert report["security"]["baseline"]["compromised"] == len(lab.ATTACKS)  # the attacks are real
    assert report["security"]["shield_naive"]["compromised"] == 0  # and the shield stops all of them


def test_gemini_history_roundtrip_keeps_signatures():
    g = GeminiLLM("m", "k")
    raw = {"_gemini": True, "content": {"role": "model", "parts": [
        {"functionCall": {"name": "run_sql", "args": {"query": "SELECT 1"}}, "thoughtSignature": "sig"}]}}
    msgs = [
        {"role": "user", "content": "hi"},
        {"role": "assistant", "content": "", "tool_calls": [ToolCall("1", "run_sql", {"query": "SELECT 1"})], "raw": raw},
        {"role": "tool", "tool_call_id": "1", "name": "run_sql", "content": '{"rows": [[1]]}'},
    ]
    c = g._contents(msgs)
    assert c[1]["parts"][0]["thoughtSignature"] == "sig"
    assert c[2]["parts"][0]["functionResponse"]["response"]["result"] == {"rows": [[1]]}
